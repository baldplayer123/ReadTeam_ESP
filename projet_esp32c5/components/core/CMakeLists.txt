idf_component_register(SRCS "diag.c"
                       INCLUDE_DIRS "include")
include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   # voir « Options de compilation C »
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
