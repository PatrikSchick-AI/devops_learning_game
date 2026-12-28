#!/usr/bin/env bash
# Pustí zkouska_disku.gd nad složkou dat na malém disku v paměti. Vlastní přípojné body nepotřebují práva roota.
set -euo pipefail
p=$(dirname "$(dirname "$(readlink -f "$0")")")
XDG_DATA_HOME=$(mktemp -d); export XDG_DATA_HOME p
trap 'rmdir "$XDG_DATA_HOME"' EXIT
unshare --user --mount --map-root-user bash -c 'mount -t tmpfs -o size=512k tmpfs "$XDG_DATA_HOME" &&
	timeout 120 godot --headless --path "$p" -s res://nastroje/zkouska_disku.gd' 2>&1 </dev/null | tee /dev/stderr | grep "^HRA chyb: 0" >/dev/null  # s -q by roura spadla na tom, co Godot vypíše po posledním řádku
