#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"
#include "esp_wifi_types.h"

// F15 : la radio Wi-Fi a un propriétaire unique. Le scan (scan_task) la détient par défaut ;
// toute autre fonction est un « travail » soumis à radio_submit(), exécuté seul par radio_task,
// qui rend ensuite la radio au scan (retour forcé en WIFI_MODE_STA).
// Règle d'or : seul radio.c appelle esp_wifi_set_mode() et démarre un SoftAP.

typedef struct {
    const char *name;                 // pour les logs et l'état (courte)
    wifi_mode_t needs;                // mode appliqué par l'arbitre avant run() (WIFI_MODE_NULL : aucun)
    esp_err_t (*run)(void *arg);      // cycle de vie complet ; sonde radio_should_stop() s'il dure
    void *arg;                        // contexte copié par radio_submit() dans la file
    size_t arg_size;                  // taille du contexte ; 0 si arg == NULL
    uint32_t max_s;                   // durée max ; 0 = pas d'échéance (arrêt explicite)
} radio_job_t;

esp_err_t radio_start(void);              // à appeler après wifi_scan_init() (qui crée les netifs Wi-Fi
                                          // avant esp_wifi_start()) et avant session_start()
esp_err_t radio_submit(const radio_job_t *job);   // non bloquant (handler MQTT, serveur HTTP)
void radio_stop_current(void);            // demande l'arrêt du travail en cours
void radio_scan_gate(void);               // appelée par scan_task : se gare tant que la radio est prise
bool radio_should_stop(void);             // le travail sonde ce drapeau
void radio_touch(uint32_t s);             // réarme l'échéance du travail (requête HTTP reçue)
void radio_wdt_reset(void);               // nourrit le watchdog depuis un travail
const char *radio_current_name(void);     // nom du travail en cours, "" sinon (pour /status)
bool radio_is_busy(void);                 // vrai pendant un travail
