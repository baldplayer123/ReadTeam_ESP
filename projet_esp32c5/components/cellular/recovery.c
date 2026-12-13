#include <inttypes.h>
#include <stdio.h>      // snprintf (ligne de diagnostic)
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_timer.h"
#include "esp_system.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "cellular.h"
#include "cellular_priv.h"

// F4 : reconnexion et récupération. Escalade : relance PPP/CMUX -> redémarrage matériel du modem
// (PWR) -> redémarrage de l'ESP32 après RECOVERY_MAX_HW_RESETS redémarrages du modem sans effet.
// Une simple absence de couverture ne redémarre jamais l'ESP32 (F4-04).

static const char *TAG = "recovery";

static int64_t  s_lost_us;          // début de la perte d'IP (0 : connecté)
static int64_t  s_next_us;          // prochain essai
static int      s_fail;             // essais depuis la perte
static int      s_ppp_fail;         // relances CMUX+PPP consécutives sans retour d'IP
static int      s_hw_resets_seq;    // redémarrages matériels consécutifs sans retour de l'IP
static int      s_sim_fail;         // essais consécutifs avec SIM pas prête (lien 4G jamais établi)
static int      s_sim_resets;       // redémarrages matériels déclenchés par la SIM
static uint32_t s_reconnects;       // relances PPP (F4-06)
static uint32_t s_hw_resets;        // redémarrages matériels du modem (F4-06)

void cellular_count_hw_reset(void)
{
    s_hw_resets++;
    s_hw_resets_seq++;
}

void cellular_get_stats(uint32_t *reconnects, uint32_t *hw_resets)
{
    *reconnects = s_reconnects;
    *hw_resets  = s_hw_resets;
}

// ---------------------------------------------------------------------------
// Diagnostic d'escalade (F4) : pendant une panne, il faut distinguer une absence de couverture,
// un UART saturé et une RAM interne basse. Une seule ligne compacte est écrite avant chaque
// escalade et avant chaque relance CMUX+PPP, SANS aucune commande AT supplémentaire : le canal
// est pris en exclusivité par cellular_supervise() et la récupération ne doit pas s'allonger.
// Le CSQ vient du cache lu pendant la marche normale, l'enregistrement du dernier contrôle
// réellement effectué ; une donnée absente est affichée « inconnu ».
// ---------------------------------------------------------------------------

static int      s_dbm;              // dernier CSQ connu (dBm ; 0 : inconnu)
static int64_t  s_dbm_us;           // date de cette lecture
static int      s_reg = -1;         // dernier enregistrement connu : -1 inconnu, 0 non, 1 oui

static void log_diag(esp_log_level_t level, const char *why)
{
    int64_t now = esp_timer_get_time();
    long long lost = s_lost_us != 0 ? (long long)(now - s_lost_us) / 1000000 : 0;
    const char *reg_txt = s_reg < 0 ? "inconnu" : (s_reg != 0 ? "oui" : "non");
    char sig[64];

    if (s_dbm != 0) {
        snprintf(sig, sizeof sig, "%d dBm (il y a %lld s)", s_dbm, (long long)(now - s_dbm_us) / 1000000);
    } else {
        snprintf(sig, sizeof sig, "inconnu");
    }

    ESP_LOG_LEVEL_LOCAL(level, TAG,
                        "diag %s : sans IP %lld s (essai %d), relances PPP %d/%d, CSQ %s, enreg. %s,"
                        " RAM interne %u o (bloc %u o)",
                        why, lost, s_fail, s_ppp_fail, RECOVERY_MAX_PPP_FAILS, sig, reg_txt,
                        (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL),
                        (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));
}

// Sort de CMUX/PPP. Si le modem est muet, esp_modem ne peut pas fermer le CMUX proprement
// et reste dans cet état : on force alors l'état « indéfini », d'où toutes les transitions repartent.
static void leave_data_mode(esp_modem_dce_t *dce)
{
    esp_modem_dce_mode_t m = esp_modem_get_mode(dce);
    if (m == ESP_MODEM_MODE_COMMAND || m == ESP_MODEM_MODE_UNDEF) {
        return;
    }
    if (esp_modem_set_mode(dce, ESP_MODEM_MODE_COMMAND) != ESP_OK) {
        ESP_LOGW(TAG, "sortie de CMUX impossible (mode %d) : état esp_modem réinitialisé", (int)m);
        esp_modem_set_mode(dce, ESP_MODEM_MODE_UNDEF);
    }
}

// ---------------------------------------------------------------------------
// SIM : quand cellular_start() s'est arrêté sur un déverrouillage raté (SIM absente, SIM busy,
// PIN refusé), le modem répond à AT et n'a plus d'IP : sans contrôle explicite, la supervision
// boucle sur « pas de couverture » en relançant le CMUX sans jamais retenter la SIM (F4).
// ---------------------------------------------------------------------------

typedef enum {
    SIM_OK,         // SIM déverrouillée : l'essai peut continuer (enregistrement, CMUX)
    SIM_LATER,      // pas prête : rien de plus à tenter avant le prochain essai
    SIM_RESTARTED,  // modem redémarré et mise en route déjà relancée
} sim_result_t;

static sim_result_t try_sim(esp_modem_dce_t *dce)
{
    esp_modem_sim_pin_state_t st = ESP_MODEM_SIM_PIN_STATE_UNKNOWN;
    esp_err_t err = esp_modem_read_pin_state(dce, &st);
    if (err == ESP_OK && st == ESP_MODEM_SIM_PIN_STATE_READY) {
        if (s_sim_fail != 0) {
            ESP_LOGI(TAG, "SIM de nouveau prête après %d essai(s)", s_sim_fail);
        }
        s_sim_fail = 0;
        return SIM_OK;
    }

    s_sim_fail++;
    ESP_LOGW(TAG, "SIM pas prête (état %d, AT+CPIN? %s), échec %d", (int)st,
             esp_err_to_name(err), s_sim_fail);

    if (err == ESP_OK && st == ESP_MODEM_SIM_PIN_STATE_NEED_PUK) {
        ESP_LOGE(TAG, "SIM bloquée en PUK : aucun déverrouillage automatique possible");
        return SIM_LATER;                           // un redémarrage du modem n'y changerait rien
    }
    // Déverrouillage à retenter : la carte demande un PIN (rien ne se fera sans lui, y compris
    // après un redémarrage), ou l'échec est récent (SIM pas encore initialisée quand
    // cellular_start() a abandonné). Le PIN n'est jamais renvoyé s'il a été refusé (protection PUK).
    bool retry_unlock = (err == ESP_OK && st == ESP_MODEM_SIM_PIN_STATE_NEED_PIN) ||
                        s_sim_fail < RECOVERY_MAX_SIM_FAILS;
    if (retry_unlock) {
        if (cellular_sim_unlock() == ESP_OK) {
            s_sim_fail = 0;
            return SIM_OK;
        }
        return SIM_LATER;
    }
#if MODEM_PWRKEY >= 0
    if (s_sim_resets < RECOVERY_MAX_HW_RESETS) {
        log_diag(ESP_LOG_WARN, "SIM pas prête");
        ESP_LOGW(TAG, "SIM toujours pas prête : redémarrage matériel %d/%d",
                 s_sim_resets + 1, RECOVERY_MAX_HW_RESETS);
        s_sim_resets++;
        s_sim_fail = 0;
        cellular_power_cycle();
        s_hw_resets++;                              // F4-06 : statistiques seulement, jamais esp_restart()
        esp_err_t rerr = cellular_bring_up(cellular_sync_after_power_cycle, RECOVERY_REG_WAIT_S);
        ESP_LOGI(TAG, "modem relancé : %s", esp_err_to_name(rerr));
        return SIM_RESTARTED;
    }
    ESP_LOGE(TAG, "SIM toujours pas prête après %d redémarrages du modem : vérifier la carte",
             s_sim_resets);
#else
    ESP_LOGE(TAG, "SIM pas prête et broche PWR non câblée : intervention manuelle nécessaire");
#endif
    return SIM_LATER;
}

static void try_recover(esp_modem_dce_t *dce)
{
    leave_data_mode(dce);

    if (cellular_sync_at(3) != ESP_OK) {
        log_diag(ESP_LOG_WARN, "modem muet");
#if MODEM_PWRKEY >= 0
        if (s_hw_resets_seq >= RECOVERY_MAX_HW_RESETS) {
            ESP_LOGE(TAG, "modem muet après %d redémarrages matériels : redémarrage de l'ESP32", s_hw_resets_seq);
            vTaskDelay(pdMS_TO_TICKS(100));             // laisse partir la ligne de log
            esp_restart();
        }
        ESP_LOGW(TAG, "modem muet : redémarrage matériel %d/%d", s_hw_resets_seq + 1, RECOVERY_MAX_HW_RESETS);
        cellular_power_cycle();
        cellular_count_hw_reset();
        esp_err_t err = cellular_bring_up(cellular_sync_after_power_cycle, RECOVERY_REG_WAIT_S);
        ESP_LOGI(TAG, "modem relancé : %s", esp_err_to_name(err));
#else
        ESP_LOGE(TAG, "modem muet et broche PWR non câblée : coupure d'alimentation manuelle nécessaire");
#endif
        return;
    }

    // SIM avant réseau : sans carte déverrouillée, l'enregistrement ne peut pas aboutir et la
    // relance du CMUX ne changerait rien (cellular_start() abandonné sur la SIM, F4).
    sim_result_t sim = try_sim(dce);
    if (sim != SIM_OK) {
        return;
    }

    if (cellular_wait_registered(RECOVERY_REG_WAIT_S, false) != ESP_OK) {
        s_reg = 0;
        ESP_LOGW(TAG, "modem vivant mais pas de couverture : on attend");
        s_ppp_fail = 0;                             // F4-04 : pas de couverture != PPP bloqué
        return;
    }
    s_reg = 1;

    if (s_ppp_fail >= RECOVERY_MAX_PPP_FAILS) {
        log_diag(ESP_LOG_WARN, "PPP bloqué");
#if MODEM_PWRKEY >= 0
        if (s_hw_resets_seq >= RECOVERY_MAX_HW_RESETS) {
            ESP_LOGE(TAG, "PPP sans IP après %d redémarrages matériels : redémarrage de l'ESP32",
                     s_hw_resets_seq);
            vTaskDelay(pdMS_TO_TICKS(100));         // laisse partir la ligne de log
            esp_restart();
        }
        ESP_LOGW(TAG, "PPP bloqué après %d relances sans IP : redémarrage matériel %d/%d",
                 s_ppp_fail, s_hw_resets_seq + 1, RECOVERY_MAX_HW_RESETS);
        s_ppp_fail = 0;
        cellular_power_cycle();
        cellular_count_hw_reset();
        esp_err_t rerr = cellular_bring_up(cellular_sync_after_power_cycle, RECOVERY_REG_WAIT_S);
        ESP_LOGI(TAG, "modem relancé (escalade PPP) : %s", esp_err_to_name(rerr));
        return;
#else
        ESP_LOGE(TAG, "PPP bloqué après %d relances sans IP et broche PWR non câblée", s_ppp_fail);
        s_ppp_fail = 0;
#endif
    }

    log_diag(ESP_LOG_INFO, "relance CMUX + PPP");
    esp_err_t err = esp_modem_set_mode(dce, ESP_MODEM_MODE_CMUX);
    s_reconnects++;
    s_ppp_fail++;
    ESP_LOGI(TAG, "relance CMUX + PPP n°%" PRIu32 " (sans IP %d/%d) : %s",
             s_reconnects, s_ppp_fail, RECOVERY_MAX_PPP_FAILS, esp_err_to_name(err));
}

void cellular_supervise(void)
{
    esp_modem_dce_t *dce = cellular_dce();
    if (dce == NULL) {
        return;                                     // cellular_start() n'a pas pu créer le modem
    }
    int64_t now = esp_timer_get_time();

    if (cellular_is_connected()) {
        if (s_lost_us != 0) {
            ESP_LOGI(TAG, "IP de retour après %lld s et %d essai(s)", (long long)((now - s_lost_us) / 1000000), s_fail);
        }
        s_lost_us = 0;
        s_fail = 0;
        s_ppp_fail = 0;
        s_hw_resets_seq = 0;
        s_sim_fail = 0;
        s_sim_resets = 0;
        s_reg = 1;
        // CSQ mémorisé pour le diagnostic d'escalade : lu ici, canal AT libre, jamais pendant la
        // récupération. Une lecture par SIGNAL_PERIOD_S suffit pour situer la couverture.
        if (now - s_dbm_us >= (int64_t)SIGNAL_PERIOD_S * 1000000) {
            s_dbm_us = now;
            s_dbm = 0;                              // pas de réponse = inconnu, pas la dernière valeur
            cellular_get_signal_dbm(&s_dbm);
        }
        return;
    }
    if (s_lost_us == 0) {
        s_lost_us = now;
        s_next_us = now + (int64_t)RECOVERY_FIRST_DELAY_S * 1000000;
        ESP_LOGW(TAG, "pas d'IP : premier essai dans %d s", RECOVERY_FIRST_DELAY_S);
        return;
    }
    if (now < s_next_us) {
        return;
    }

    s_fail++;
    ESP_LOGW(TAG, "pas d'IP depuis %lld s, essai %d", (long long)((now - s_lost_us) / 1000000), s_fail);
    cellular_exclusive_begin();                     // F5-03 : cellular_at() échoue tout de suite pendant l'essai
    try_recover(dce);
    cellular_exclusive_end();

    // Délai croissant : 10, 20, 40, 80, 160, puis plafonné à RECOVERY_BACKOFF_MAX_S (F4-03).
    int shift = s_fail < 6 ? s_fail - 1 : 5;
    int d = RECOVERY_BACKOFF_MIN_S << shift;
    if (d > RECOVERY_BACKOFF_MAX_S) {
        d = RECOVERY_BACKOFF_MAX_S;
    }
    s_next_us = esp_timer_get_time() + (int64_t)d * 1000000;
    ESP_LOGI(TAG, "prochain contrôle dans %d s (si pas d'IP d'ici là)", d);
}
