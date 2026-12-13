idf_component_register(SRCS "mqtt.c" "queue.c" "wigle.c" "commands.c" "ota.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core
                       PRIV_REQUIRES esp_hw_support mqtt cjson esp_timer esp_app_format
                                     esp_https_ota app_update esp_http_client mbedtls scanners)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
