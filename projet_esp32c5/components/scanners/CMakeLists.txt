idf_component_register(SRCS "wifi_scan.c" "ble_scan.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
