set(cloud_srcs "mqtt.c" "queue.c" "wigle.c" "commands.c" "ota.c")

# G-08 / F11-06 : avec CONFIG_APP_MQTT_TLS, la CA du broker (server/setup.sh -> certs/ca.crt,
# hors dépôt) est embarquée dans l'image et sert de seule ancre de confiance au client MQTT.
# Absente, la compilation passe quand même (CLOUD_EMBED_CA non défini) et mqtt.c retombe sur le
# bundle de CA d'ESP-IDF, avec un avertissement au démarrage.
set(cloud_embed "")
set(cloud_tls_ok OFF)
if(CONFIG_APP_MQTT_TLS)
    if(EXISTS "${CMAKE_CURRENT_LIST_DIR}/certs/ca.crt")
        set(cloud_embed "EMBED_TXTFILES" "certs/ca.crt")
        set(cloud_tls_ok ON)
        message(STATUS "cloud : MQTT TLS, CA du broker embarquée (certs/ca.crt)")
    else()
        message(WARNING "cloud : MQTT TLS activé sans certs/ca.crt "
                        "(lancez server/setup.sh) ; vérification par le bundle de CA d'ESP-IDF")
    endif()
endif()

idf_component_register(SRCS ${cloud_srcs}
                       INCLUDE_DIRS "include"
                       REQUIRES core
                       PRIV_REQUIRES esp_hw_support mqtt cjson esp_timer esp_app_format
                                     esp_https_ota app_update esp_http_client mbedtls scanners
                       ${cloud_embed})
if(cloud_tls_ok)
    target_compile_definitions(${COMPONENT_LIB} PRIVATE CLOUD_EMBED_CA)
endif()
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
