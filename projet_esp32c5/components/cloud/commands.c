#include <stdbool.h>
#include <string.h>
#include "cJSON.h"
#include "esp_log.h"
#include "cloud.h"
#include "cloud_priv.h"

// F13 : commandes JSON reçues sur ecole/<id>/cmd, réponse sur ecole/<id>/ack.
// Tourne dans la tâche MQTT : filtrer, analyser, appeler le handler de main, répondre. Rien de long.
// Seul le compte « server » peut publier sur cmd (ACL du broker) : c'est ce qui tient lieu de jeton
// (F13-07) tant qu'il n'y a pas de TLS.

#define CMD_MAX_DEPTH 4     // imbrication JSON max : cJSON est récursif, la pile MQTT est de 6 Ko

static const char *TAG = "cmd";
static cloud_cmd_handler_t s_handler;

void cloud_set_command_handler(cloud_cmd_handler_t fn)
{
    s_handler = fn;
}

static const char *err_code(esp_err_t e)
{
    return e == ESP_ERR_NOT_FOUND ? "unknown" : e == ESP_ERR_INVALID_ARG ? "range" : "internal";
}

// Profondeur d'imbrication de [ et { hors chaînes ; refuse avant cJSON un "[[[[…" qui ferait
// déborder la pile par récursion.
static bool depth_ok(const char *d, int n)
{
    int depth = 0;
    bool in_str = false;
    for (int i = 0; i < n; i++) {
        char c = d[i];
        if (in_str) {
            if (c == '\\') {
                i++;
            } else if (c == '"') {
                in_str = false;
            }
        } else if (c == '"') {
            in_str = true;
        } else if (c == '[' || c == '{') {
            if (++depth > CMD_MAX_DEPTH) {
                return false;
            }
        } else if (c == ']' || c == '}') {
            depth--;
        }
    }
    return true;
}

void commands_on_data(esp_mqtt_event_handle_t e)
{
    if (e->retain) {                                              // F13-05 : sinon ré-exécutée à chaque connexion
        ESP_LOGW(TAG, "commande retenue ignorée (effacer : publier un message vide retenu sur cmd)");
        return;
    }
    if (e->current_data_offset != 0 || e->data_len != e->total_data_len || e->data_len > CMD_MAX_BYTES) {
        ESP_LOGW(TAG, "message fragmenté ou trop long (%d o) ignoré", e->total_data_len);
        return;
    }
    cJSON *req = depth_ok(e->data, e->data_len) ? cJSON_ParseWithLength(e->data, (size_t)e->data_len) : NULL;
    cJSON *rep = cJSON_CreateObject();
    if (rep == NULL) {
        cJSON_Delete(req);
        return;
    }
    const cJSON *cmd = cJSON_GetObjectItemCaseSensitive(req, "cmd");     // NULL accepté
    const cJSON *rid = cJSON_GetObjectItemCaseSensitive(req, "rid");
    if (rid != NULL && (cJSON_IsNumber(rid) || cJSON_IsString(rid))) {
        cJSON_AddItemToObject(rep, "rid", cJSON_Duplicate(rid, false));
    }

    if (!cJSON_IsString(cmd) || cmd->valuestring == NULL) {
        cJSON_AddFalseToObject(rep, "ok");
        cJSON_AddStringToObject(rep, "err", "json");
        ESP_LOGW(TAG, "JSON invalide (%d o) : %.*s", e->data_len, e->data_len < 96 ? e->data_len : 96, e->data);
    } else {
        cJSON_AddStringToObject(rep, "cmd", cmd->valuestring);
        esp_err_t err = s_handler ? s_handler(cmd->valuestring, req, rep) : ESP_ERR_NOT_FOUND;
        cJSON_AddBoolToObject(rep, "ok", err == ESP_OK);
        if (err != ESP_OK) {
            cJSON_AddStringToObject(rep, "err", err_code(err));
        }
        ESP_LOGI(TAG, "%.32s -> %s", cmd->valuestring, err == ESP_OK ? "ok" : err_code(err));
    }

    char *out = cJSON_PrintUnformatted(rep);
    if (out != NULL) {
        esp_mqtt_client_publish(g_mqtt, TOPIC("ack"), out, 0, 1, 0);
        cJSON_free(out);
    }
    cJSON_Delete(rep);
    cJSON_Delete(req);
}
