#!/usr/bin/env bash
# Všechny zkoušky bytu za sebou: vsechny.sh [složka na snímky]. Skončí chybou, když neprojde kterákoli z nich.
set -uo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); spatne=0
data=$(mktemp -d) || exit 1  # bez vlastní složky by zkoušky mazaly hráčův postup
trap 'rm -rf "$data"' EXIT
vysledek() { printf '%-34s %s\n' "$1" "$2"; }

export XDG_DATA_HOME=$data  # žádná zkouška nesmí sáhnout na hráčův postup
for z in hra/zkouska_hra pohyb/zkouska_pohybu most/zkouska_most postavy/zkouska_kostry nastroje/zkouska_potize svet/zkouska_opotrebeni; do
	# Godot skončí nulou i po chybě skriptu, proto se čte i výpis.
	if ven=$(timeout 900 godot --headless --path "$p" -s "res://$z.gd" 2>&1 </dev/null) && ! grep -q "SCRIPT ERROR" <<<"$ven"; then vysledek "$z" OK
	else vysledek "$z" CHYBA; tail -15 <<<"$ven"; spatne=1; fi
done
if ven=$("$p/nastroje/zkouska_pojistky.sh" 2>&1); then vysledek nastroje/zkouska_pojistky OK
else vysledek nastroje/zkouska_pojistky CHYBA; grep CHYBA <<<"$ven"; spatne=1; fi
if ven=$("$p/nastroje/zkouska_disku.sh" 2>&1); then vysledek nastroje/zkouska_disku OK
else vysledek nastroje/zkouska_disku CHYBA; grep HRA <<<"$ven"; spatne=1; fi
export VELIKOST
for z in {nastroje/zkouska_{hry,dalsi_den,ovladani},pohyb/zkouska_kliku,hud/zkouska_{vstupy,stavu},pocitac/zkouska_{pocitac,kurz}}:1920x1080 svet/zkouska_svetla:256x256; do
	VELIKOST=${z#*:}; z=${z%:*}
	if ven=$("$p/nastroje/zkus.sh" "$z" ${1:+"$1/$(basename "$z")"} 2>&1); then vysledek "$z" OK
	else vysledek "$z" CHYBA; grep -v "HRA OK" <<<"$ven"; spatne=1; fi
done
exit $spatne
