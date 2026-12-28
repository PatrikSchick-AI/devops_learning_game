#!/usr/bin/env bash
# Jedna zkouška se skutečnou grafikou, mimo plochu a s vlastním postupem: zkus.sh <nastroje/zkouska_hry> [složka na snímky]
# Zvuk jde do prázdna, zkouška nesmí hrát tomu, kdo u počítače zrovna sedí.
# Velikost obrazu jde změnit proměnnou VELIKOST=2560x1440. Spadne i na chybě skriptu, kterou zkouška sama nevidí.
set -euo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")"); v=${VELIKOST:-1920x1080}
data=$(mktemp -d); zaznam=$(mktemp); trap 'rm -rf "$data" "$zaznam"' EXIT
[ -z "${2:-}" ] || mkdir -p "$2"
kod=0
XDG_DATA_HOME=$data timeout -k 5 "${LIMIT:-400}" gamescope --backend headless -W "${v%x*}" -H "${v#*x}" -- \
	godot --audio-driver Dummy --path "$p" --resolution "$v" -s "res://$1.gd" -- ${2:+"$(realpath "$2")"} >"$zaznam" 2>&1 </dev/null || kod=$?
grep "^HRA " "$zaznam" || true
grep -E "SCRIPT ERROR|^ERROR|nemá pohyb" "$zaznam" | sort | uniq -c | sort -rn | head -20 || true
[ "$kod" = 0 ] && grep -q "^HRA chyb: 0" "$zaznam" && ! grep -q "SCRIPT ERROR" "$zaznam" || { echo "ZKOUŠKA NEPROŠLA (kód $kod)"; exit 1; }
