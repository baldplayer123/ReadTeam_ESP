"""Analyse d'un log d'endurance (F14-T6, F14-T7).

Usage : python tools/analyse_log.py monitor.log
Log enregistré par `idf.py -B build-release monitor --timestamps` (Ctrl+T Ctrl+L), ou redirection.
Ne lit que des compteurs et des tailles : aucune position ni adresse n'est affichée.
"""
import re
import sys

mins, resets, errors, health, sessions, sent = [], [], {}, [], 0, 0
for line in open(sys.argv[1], encoding="utf-8", errors="replace"):
    m = re.search(r"\[(?:santé|session)\] RAM interne : libre \d+ o, min (\d+) o", line)
    if m:
        mins.append(int(m.group(1)))
    m = re.search(r"reset (\w+), démarrage n°(\d+)", line)
    if m:
        resets.append(f"{m.group(1)} n°{m.group(2)}")
    if re.search(r"session: #\d+ fix", line):
        sessions += 1
    if re.search(r"cloud: #\d+ envoyée", line):
        sent += 1
    m = re.search(r"sup: santé (.*)", line)
    if m:
        health.append(m.group(1))
    m = re.search(r"\bE \(\d+\) (\w+): (.{0,60})", line)
    if m:
        key = f"{m.group(1)}: {re.sub(r'[0-9]+', 'N', m.group(2))}"
        errors[key] = errors.get(key, 0) + 1

print(f"démarrages : {len(resets)} {resets}")
print(f"sessions : {sessions} faites, {sent} envoyées")
print(f"lignes de santé : {len(health)}" + (f" ; dernière : {health[-1]}" if health else ""))
print(f"lignes E : {sum(errors.values())}")
for k, n in sorted(errors.items(), key=lambda kv: -kv[1]):
    print(f"  {n:5d} × {k}")
if len(mins) >= 20:
    q = len(mins) // 4
    a, b = sum(mins[q:2 * q]) / q, sum(mins[-q:]) / q
    print(f"min RAM interne : 2e quart {a:.0f} o, dernier quart {b:.0f} o, écart {b - a:+.0f} o")
    print("OK" if b - a > -1024 else "BAISSE : chercher une fuite (F2-06)")
else:
    print(f"mesures RAM : {len(mins)} (au moins 20 pour conclure)")
