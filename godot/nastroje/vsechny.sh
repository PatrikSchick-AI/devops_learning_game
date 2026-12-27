#!/usr/bin/env bash
# Všechny zkoušky bytu za sebou. Skončí chybou, když neprojde kterákoli z nich.
set -uo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); spatne=0; vysledek() { printf '%-34s %s\n' "$1" "$2"; }

for z in hra/zkouska_hra pohyb/zkouska_pohybu most/zkouska_most postavy/zkouska_kostry; do
	# Godot skončí nulou i po chybě skriptu, proto se čte i výpis.
	if ven=$(timeout 300 godot --headless --path "$p" -s "res://$z.gd" 2>&1 </dev/null) && ! grep -q "SCRIPT ERROR" <<<"$ven"; then vysledek "$z" OK
	else vysledek "$z" CHYBA; tail -15 <<<"$ven"; spatne=1; fi
done
for z in zkouska_hry zkouska_dalsi_den zkouska_ovladani; do
	if ven=$("$p/nastroje/zkus.sh" "$z" ${1:+"$1/$z"} 2>&1); then vysledek "nastroje/$z" OK
	else vysledek "nastroje/$z" CHYBA; grep -v "HRA OK" <<<"$ven"; spatne=1; fi
done
exit $spatne
