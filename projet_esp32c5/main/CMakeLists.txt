# main dépend implicitement de tous les composants du projet.
idf_component_register(SRCS "app_main.c" "status.c" "supervision.c"
                       INCLUDE_DIRS ".")
include(${CMAKE_CURRENT_LIST_DIR}/../cmake/warnings.cmake)
target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
