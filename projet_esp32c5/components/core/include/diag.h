#pragma once
#include <stdint.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_system.h"     // esp_reset_reason_t
#include "app_config.h"   // DIAG_ERR_LINES, DIAG_ERR_LINE_LEN, HEAP_ALERT_BYTES

// --- F1 : identification du firmware et journal des erreurs récentes ---

// Incrémente et renvoie le numéro de démarrage gardé en NVS (0 si NVS indisponible).
// nvs_flash_init() doit avoir été appelé avant.
uint32_t diag_boot_count_increment(void);

// Nom court d'une cause de reset ("POWERON", "PANIC", "TASK_WDT"…), pour les logs et l'état (F13/F14).
const char *diag_reset_str(esp_reset_reason_t r);

// Logue nom, version, date de build, version d'IDF, révision de puce, cause du reset, n° de démarrage.
void diag_print_boot_info(uint32_t boot);

// Branche le hook de log qui recopie les lignes E et W dans un tampon circulaire en RAM (F1-05).
void diag_log_capture_start(void);

// Copie les lignes E/W récentes, de la plus ancienne à la plus récente ; renvoie leur nombre.
int diag_recent_errors(char (*out)[DIAG_ERR_LINE_LEN], int max);

// --- F2 : mesure de la RAM ---

// Enregistre le callback d'allocation échouée (F2-05). À appeler en tête d'app_main.
void diag_init(void);

// RAM interne : libre, minimum, plus gros bloc, fragmentation ; PSRAM libre ; W sous HEAP_ALERT_BYTES.
void diag_print_mem(const char *where);

// Octets de pile jamais utilisés par la tâche t (NULL : tâche courante).
void diag_print_stack(const char *name, TaskHandle_t t);

// Tableau des tâches et part de CPU (build debug ; sans effet sinon). Tampon statique : une seule tâche appelante.
void diag_print_tasks(void);
