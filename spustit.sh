#!/usr/bin/env bash
# Spustí hru LOCALHOST. Přepínač --okno ji pustí v okně místo přes celou obrazovku.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")/godot"
command -v godot >/dev/null || { echo "Chybí Godot 4.8 (příkaz godot)."; exit 3; }
command -v node >/dev/null || { echo "Chybí Node.js 20 (příkaz node), běží na něm servery ve hře."; exit 3; }
[ -f podklady/byt.glb ] || { echo "Chybí podklady/ z Blenderu. Postup je v README.md, část LOCALHOST."; exit 2; }
# Dvě spuštěné hry by si navzájem přepisovaly postup.
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/localhost-hra.zamek"
flock -n 9 || { echo "Hra už běží."; exit 1; }
# Po aktualizaci by Godot nové třídy a zvuky sám nenašel a hlavní scéna by se nenačetla.
if [ ! -f .godot/pripraveno ] || [ -n "$(find . -path ./.godot -prune -o -type f -cnewer .godot/pripraveno -print -quit)" ]; then
	echo "Připravuju nové soubory (napoprvé asi minutu)…"
	godot --headless --import >/dev/null 2>&1 && touch .godot/pripraveno || true
fi
rezim=--fullscreen; [ "${1:-}" = "--okno" ] && rezim=--windowed
exec godot $rezim
