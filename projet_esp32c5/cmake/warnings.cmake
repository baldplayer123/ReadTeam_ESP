# Avertissements stricts, appliqués uniquement au code du projet (PRIVATE).
# Inclus par chaque CMakeLists.txt de composant :
#   include(${CMAKE_CURRENT_LIST_DIR}/../../cmake/warnings.cmake)   (main : ../cmake)
#   target_compile_options(${COMPONENT_LIB} PRIVATE ${APP_C_WARNINGS})
set(APP_C_WARNINGS
    -Wall -Wextra -Werror          # base ; tout avertissement bloque le build
    # ESP-IDF ajoute avant nous des -Wno-error=… ciblés, qui l'emportent sur -Werror :
    # on les annule un par un, et on rétablit -Wsign-compare (désactivé par ESP-IDF).
    -Werror=unused-function -Werror=unused-variable -Werror=unused-but-set-variable
    -Werror=deprecated-declarations -Werror=extra
    -Wsign-compare
    -Wshadow                       # variable locale qui en masque une autre
    -Wformat=2                     # formats printf non littéraux, %s sur NULL…
    -Wformat-truncation=2          # snprintf qui peut tronquer (CSV WiGLE, JSON)
    -Wstrict-prototypes            # f() au lieu de f(void)
    -Wmissing-prototypes           # fonction non static sans déclaration dans un .h
    -Wpointer-arith -Wcast-qual
    -Wlogical-op -Wduplicated-cond -Wduplicated-branches
    -Wnull-dereference
    -Wvla                          # pas de tableau de taille variable sur la pile
    -Wdouble-promotion             # float promu en double sans le vouloir
    -Wstack-usage=1536             # fonction dont la trame dépasse 1,5 Ko
    -fstack-usage                  # fichier .su par fichier source (taille de trame)
)
if(APP_ANALYZER)                   # build d'analyse : idf.py -B build-analyse -D APP_ANALYZER=1 build
    list(APPEND APP_C_WARNINGS -fanalyzer)
endif()
