#pragma once
// En-tête PRIVÉ du composant cloud (hors include/) : partagé par mqtt.c, puis telemetry.c (F12)
// et commands.c (F13), sans être visible des autres composants.
#include "mqtt_client.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "app_config.h"

#define TOPIC(x)        "ecole/" DEVICE_ID "/" x

#define BIT_CONNECTED   BIT0        // entre MQTT_EVENT_CONNECTED et MQTT_EVENT_DISCONNECTED (F11-04)
#define BIT_PUBACK      BIT1        // un PUBACK est arrivé (F12) ; s_last_puback_id dit lequel

extern esp_mqtt_client_handle_t g_mqtt;
extern EventGroupHandle_t s_eg;
extern volatile int s_last_puback_id;
