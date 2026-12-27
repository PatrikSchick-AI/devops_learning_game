#!/usr/bin/env bash
# Všechny zkoušky bytu za sebou. Skončí chybou, když neprojde kterákoli z nich.
set -uo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); spatne=0
data=$(mktemp -d) || exit 1  # bez vlastní složky by zkoušky mazaly hráčův postup
trap 'rm -rf "$data"' EXIT
vysledek() { printf '%-34s %s\n' "$1" "$2"; }

export XDG_DATA_HOME=$data  # žádná zkouška nesmí sáhnout na hráčův postup
for z in hra/zkouska_hra pohyb/zkouska_pohybu most/zkouska_most postavy/zkouska_kostry nastroje/zkouska_potize; do
	# Godot skončí nulou i po chybě skriptu, proto se čte i výpis.
	if ven=$(timeout 300 godot --headless --path "$p" -s "res://$z.gd" 2>&1 </dev/null) && ! grep -q "SCRIPT ERROR" <<<"$ven"; then vysledek "$z" OK
	else vysledek "$z" CHYBA; tail -15 <<<"$ven"; spatne=1; fi
done
if ven=$("$p/nastroje/zkouska_pojistky.sh" 2>&1); then vysledek nastroje/zkouska_pojistky OK
else vysledek nastroje/zkouska_pojistky CHYBA; grep CHYBA <<<"$ven"; spatne=1; fi
for z in zkouska_hry zkouska_dalsi_den zkouska_ovladani; do
	if ven=$("$p/nastroje/zkus.sh" "$z" ${1:+"$1/$z"} 2>&1); then vysledek "nastroje/$z" OK
	else vysledek "nastroje/$z" CHYBA; grep -v "HRA OK" <<<"$ven"; spatne=1; fi
done
# Zkoušky s grafikou mimo hlavní scénu: cesta|velikost okna|argumenty
for r in 'svet/zkouska_svetla|256x256|' 'hud/zkouska_vstupy|1920x1080|' 'pocitac/zkouska_pocitac|1920x1080|-- cela'; do
	IFS='|' read -r z v arg <<<"$r"
	if ven=$(timeout -k 5 400 gamescope --backend headless -W "${v%x*}" -H "${v#*x}" -- godot --path "$p" --resolution "$v" -s "res://$z.gd" $arg 2>&1 </dev/null) &&
		! grep -Eq "SCRIPT ERROR|CHYBA" <<<"$ven" && grep -Eqi "^ok|OK  " <<<"$ven"; then vysledek "$z" OK
	else vysledek "$z" CHYBA; grep -E "SCRIPT ERROR|CHYBA" <<<"$ven" | head -20; spatne=1; fi
done
exit $spatne
