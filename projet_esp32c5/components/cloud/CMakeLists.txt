idf_component_register(SRCS "mqtt.c" "queue.c"
                       INCLUDE_DIRS "include"
                       REQUIRES core
                       PRIV_REQUIRES esp_hw_support mqtt)
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
