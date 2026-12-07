#pragma once
#include <stdint.h>
#include "app_config.h"   // DIAG_ERR_LINES, DIAG_ERR_LINE_LEN

// --- F1 : identification du firmware et journal des erreurs récentes ---

// Incrémente et renvoie le numéro de démarrage gardé en NVS (0 si NVS indisponible).
// nvs_flash_init() doit avoir été appelé avant.
uint32_t diag_boot_count_increment(void);

// Logue nom, version, date de build, version d'IDF, révision de puce, cause du reset, n° de démarrage.
void diag_print_boot_info(uint32_t boot);

// Branche le hook de log qui recopie les lignes E et W dans un tampon circulaire en RAM (F1-05).
void diag_log_capture_start(void);

// Copie les lignes E/W récentes, de la plus ancienne à la plus récente ; renvoie leur nombre.
int diag_recent_errors(char (*out)[DIAG_ERR_LINE_LEN], int max);

// --- F2 : mesure de la RAM ---
void diag_init(void);
