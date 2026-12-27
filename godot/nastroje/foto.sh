#!/usr/bin/env bash
# Focení mimo plochu: foto.sh <projekt> <res://scéna.tscn> <obrázek.png> [snímků] [metoda]
# Velikost jde změnit proměnnou VELIKOST=2560x1440.
set -euo pipefail
v=${VELIKOST:-1920x1080}; p=$(realpath "$1"); shift
data=$(mktemp -d); trap 'rm -rf "$data"' EXIT
cd "$p"
[ -n "${BEZ_IMPORTU:-}" ] || timeout 600 godot --headless --path "$p" --import 2>&1 | grep -E "ERROR|WARNING: .*gd|Parse" | grep -v "Blender\|FBX" | head -40 || true
XDG_DATA_HOME=$data timeout 300 gamescope --backend headless -W "${v%x*}" -H "${v#*x}" -- godot --path "$p" --resolution "$v" -s res://nastroje/foto.gd -- "$@" 2>&1 | grep -E "FOTO|ERROR|SCRIPT|Vulkan|at:|Parse" | head -60
