idf_component_register(SRCS "modem.c" "recovery.c" "at.c" "time.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core
                       PRIV_REQUIRES esp_modem esp_netif esp_event nvs_flash esp_driver_gpio esp_timer)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
