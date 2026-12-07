idf_component_register(SRCS "gps.c" "gps_parse.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core cellular
                       PRIV_REQUIRES esp_timer)   # esp_timer_get_time() dans gps.c
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
