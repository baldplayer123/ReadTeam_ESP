idf_component_register(SRCS "radio.c" "jobs.c" "eapol.c" "portal.c" "wps.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core cloud esp_wifi
                       PRIV_REQUIRES esp_timer esp_event esp_http_server lwip esp_netif cjson)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
