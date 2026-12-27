#!/usr/bin/env bash
# Nic, co si samo spustí celou hru, se nesmí spustit nad hráčovým postupem, tedy bez vlastní XDG_DATA_HOME.
# Bez parametru zkusí všechny takové skripty, jinak jen vyjmenované (nastroje/snimky.gd).
# Domovská složka je tu prázdná a dočasná, takže ani selhání zkoušky na skutečný postup nesáhne.
set -uo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); chyb=0
domov=$(mktemp -d) || exit 1
trap 'rm -rf "$domov"' EXIT
[ $# -gt 0 ] || set -- $(cd "$p" && grep -rl --include="*.gd" "hlavni.tscn\|extends .res://nastroje/vstupy.gd" . | sed "s,^./,,")
for z; do
	for data in "" "$domov/.local/share" "$domov/.local/share/"; do
		HOME=$domov XDG_DATA_HOME=$data timeout 20 godot --headless --path "$p" -s "res://$z" >/dev/null 2>&1 </dev/null; kod=$?
		[ "$kod" = 2 ] || { echo "CHYBA $z s XDG_DATA_HOME='$data' skončil kódem $kod místo 2"; chyb=1; }
	done
	echo "ok $z"
done
exit $chyb
