#!/usr/bin/env python3
"""
Contournement du filtre de trames 802.11 brutes d'ESP-IDF (deauth/disassoc 0xA0/0xC0).

Repris de https://github.com/l3tchupkt/esp32-deauth-bypass (méthode « binary patching »).
Le script réécrit le début de ieee80211_raw_frame_sanity_check() dans
ieee80211_output.o (archive libnet80211.a) pour qu'elle retourne immédiatement 0 :
  RISC-V : « li a0, 0 ; ret »  -> 01 45 82 80

Pourquoi pas l'override au lien : sur cette branche d'IDF le symbole n'est pas weak et
les appels internes à la bibliothèque ne passent pas par le linker (--wrap inclus).
Seule la modification du binaire est fiable.

La bibliothèque d'ESP-IDF est modifiée SUR PLACE, avec une sauvegarde <lib>.orig créée
une seule fois. Utiliser --restore pour revenir à l'original.

Usage :
  python3 tools/patch_deauth.py --check      # diagnostic, ne modifie rien
  python3 tools/patch_deauth.py              # applique le patch (backup automatique)
  python3 tools/patch_deauth.py --restore    # restaure la bibliothèque d'origine
  ... --lib /chemin/libnet80211.a            # cible explicite (sinon esp32c5 du IDF_PATH)
"""
import argparse
import glob
import os
import shutil
import subprocess
import sys
import tempfile

FUNC = "ieee80211_raw_frame_sanity_check"
SECTION = ".text." + FUNC
OBJ = "ieee80211_output.o"
PATCH = bytes([0x01, 0x45, 0x82, 0x80])   # li a0, 0 ; ret (RISC-V)


def fail(msg: str) -> "None":
    print(f"ERREUR : {msg}", file=sys.stderr)
    sys.exit(1)


def find_tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    pattern = os.path.expanduser(
        "~/.espressif/tools/riscv32-esp-elf/*/riscv32-esp-elf/bin/" + name)
    hits = sorted(glob.glob(pattern))
    if hits:
        return hits[-1]
    fail(f"{name} introuvable (lance export.sh d'ESP-IDF pour l'ajouter au PATH)")


def default_lib() -> str:
    idf = os.environ.get("IDF_PATH") or os.path.expanduser("~/projetannuel/esp/esp-idf-master")
    return os.path.join(idf, "components", "esp_wifi", "lib", "esp32c5", "libnet80211.a")


def section_offset(objdump: str, obj: str) -> int:
    out = subprocess.check_output([objdump, "-h", obj], text=True)
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 7 and parts[1] == SECTION:
            return int(parts[5], 16)          # File off
    fail(f"section {SECTION} absente de {obj}")


def func_offset(objdump: str, obj: str) -> int:
    out = subprocess.check_output([objdump, "-d", "-j", SECTION, obj], text=True)
    for line in out.splitlines():
        if f"<{FUNC}>:" in line:
            return int(line.strip().split()[0], 16)
    fail(f"fonction {FUNC} absente de {SECTION}")


def read_bytes(path: str, off: int, n: int) -> bytes:
    with open(path, "rb") as f:
        f.seek(off)
        return f.read(n)


def extract(lib: str, work: str, ar: str) -> tuple:
    lib_copy = os.path.join(work, "libnet80211.a")
    shutil.copy2(lib, lib_copy)
    subprocess.check_call([ar, "x", lib_copy, OBJ], cwd=work)
    return lib_copy, os.path.join(work, OBJ)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--lib", default=None, help="chemin de libnet80211.a (défaut : IDF_PATH, esp32c5)")
    ap.add_argument("--restore", action="store_true", help="restaure la bibliothèque d'origine")
    ap.add_argument("--check", action="store_true", help="diagnostic sans modification")
    args = ap.parse_args()

    lib = args.lib or default_lib()
    if not os.path.isfile(lib):
        fail(f"bibliothèque introuvable : {lib}")

    if args.restore:
        orig = lib + ".orig"
        if not os.path.isfile(orig):
            fail(f"pas de sauvegarde {orig}")
        shutil.copy2(orig, lib)
        print(f"Restauré : {lib} <- {orig}")
        return

    objdump = find_tool("riscv32-esp-elf-objdump")
    ar = find_tool("riscv32-esp-elf-ar")
    print(f"lib      : {lib}")
    print(f"objdump  : {objdump}")
    print(f"ar       : {ar}")

    with tempfile.TemporaryDirectory() as work:
        lib_copy, obj = extract(lib, work, ar)
        off = section_offset(objdump, obj) + func_offset(objdump, obj)
        current = read_bytes(obj, off, len(PATCH))
        patched = current == PATCH
        print(f"offset   : 0x{off:x}  octets actuels : {current.hex()}  "
              f"({'déjà patché' if patched else 'non patché'})")

        if args.check:
            if patched:
                print("OK : le bypass est appliqué.")
            else:
                print("À FAIRE : lancer ce script sans --check pour patcher.")
            return

        if patched:
            return

        # Sauvegarde unique, puis réécriture du prologue.
        backup = lib + ".orig"
        if not os.path.isfile(backup):
            shutil.copy2(lib, backup)
            print(f"sauvegarde : {backup}")
        else:
            print(f"sauvegarde existante : {backup}")

        with open(obj, "r+b") as f:
            f.seek(off)
            f.write(PATCH)
        subprocess.check_call([ar, "r", lib_copy, OBJ], cwd=work)
        shutil.copy2(lib_copy, lib)

    with tempfile.TemporaryDirectory() as work:
        _, obj = extract(lib, work, ar)
        check = read_bytes(obj, off, len(PATCH))
    if check != PATCH:
        fail(f"vérification après patch : {check.hex()} (attendu {PATCH.hex()})")
    print(f"Patch appliqué et vérifié. Rebuild du firmware nécessaire.")


if __name__ == "__main__":
    main()
