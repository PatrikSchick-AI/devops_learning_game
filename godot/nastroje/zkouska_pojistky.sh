#!/usr/bin/env bash
# Nic, co si samo spustí celou hru, nesmí sáhnout na hráčův postup, ať ho má hráč ve výchozí složce, nebo ve vlastní XDG_DATA_HOME.
# Bez parametrů zkusí všechno, co hru spouští, s parametry jen vyjmenované skripty.
set -uo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); chyb=0
domov=$(mktemp -d) || exit 1
trap 'rm -rf "$domov"' EXIT
[ $# -gt 0 ] || set -- $(cd "$p" && grep -rl --include="*.gd" "hlavni.tscn\|extends .res://nastroje/vstupy.gd" . | sed "s,^./,,")
for z; do
	for data in "" "$domov/vlastni"; do
		hraci=${data:-$domov/.local/share}/godot/app_userdata
		rm -rf "$hraci"; mkdir -p "$hraci/LOCALHOST"
		for s in zivot production; do echo "postup hráče" >"$hraci/LOCALHOST/$s.json"; done
		HOME=$domov XDG_DATA_HOME=$data timeout 6 godot --headless --path "$p" -s "res://$z" >/dev/null 2>&1 </dev/null
		zbylo=$(cd "$hraci/LOCALHOST" && grep -H . ./*.json* | tr '\n' ' ')
		[ "$zbylo" = "./production.json:postup hráče ./zivot.json:postup hráče " ] && [ -d "$hraci/LOCALHOST zkouška" ] ||
			{ echo "CHYBA $z s XDG_DATA_HOME='$data' sáhl na postup hráče nebo se nespustil: $zbylo"; chyb=1; }
	done
	echo "ok $z"
done
exit $chyb
