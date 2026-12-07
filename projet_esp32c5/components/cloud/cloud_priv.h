#pragma once
// En-tête PRIVÉ du composant cloud (hors include/) : partagé par mqtt.c, puis telemetry.c (F12)
// et commands.c (F13), sans être visible des autres composants.
#include "mqtt_client.h"
#include "freertos/FreeRTOS.h"
#include <stdbool.h>
#include "freertos/event_groups.h"
#include "app_config.h"

#define TOPIC(x)        "ecole/" DEVICE_ID "/" x

#define BIT_CONNECTED   BIT0        // entre MQTT_EVENT_CONNECTED et MQTT_EVENT_DISCONNECTED (F11-04)
#define BIT_PUBACK      BIT1        // un PUBACK est arrivé (F12) ; cloud_puback_seen() dit lequel

extern esp_mqtt_client_handle_t g_mqtt;
extern EventGroupHandle_t s_eg;

// Vrai si le PUBACK du message mid est arrivé récemment. Les identifiants des derniers PUBACK sont
// gardés dans un petit anneau : un PUBACK d'un autre message (ack F13, online) ne masque pas le nôtre.
bool cloud_puback_seen(int mid);

// queue.c (F12) : pool de sessions en PSRAM, puis tâche d'envoi.
esp_err_t cloud_queue_init(void);
esp_err_t cloud_task_start(void);

// commands.c (F13) : appelée par le handler MQTT pour chaque MQTT_EVENT_DATA.
void commands_on_data(esp_mqtt_event_handle_t e);
