class_name Most
extends Node
## Spojení s terminálovou hrou, která běží vedle jako proces v Node. Čte se ve vlastním vlákně, aby obraz nikdy nečekal.

signal zmena(stav: Dictionary)
## Co se ve hře povedlo: kroky, mise, hvězdy, dovednosti, noc.
signal udalosti(seznam: Array)
signal spadlo(duvod: String)

## Kam se ukládá postup terminálové hry.
@export var soubor := "user://production.json"

var stav: Dictionary = {}
## Herní čas v bytě, podle něj jdou hodiny na serverech.
var cas := {}
var bezi := false

var _roura: FileAccess
var _pid := 0
var _vlakno: Thread
var _cekaji: Dictionary[int, Callable] = {}
var _cislo := 0
var _konci := false


func _ready() -> void:
	znovu()


## Spustí proces, i podruhé po pádu. Postup si načte ze souboru.
func znovu() -> void:
	if bezi: return
	if _vlakno and _vlakno.is_started(): _vlakno.wait_to_finish()
	var skript := ProjectSettings.globalize_path("res://").path_join("../most/spust.js").simplify_path()
	var proces := OS.execute_with_pipe("node", [skript, ProjectSettings.globalize_path(soubor)])
	if proces.is_empty():
		_padl.call_deferred("Nejde spustit Node. Zkontroluj příkaz node.")
		return
	_roura = proces.stdio
	_pid = proces.pid
	bezi = true
	_vlakno = Thread.new()
	_vlakno.start(_cti)
	posli({"co": "stav"})


## Pošle dotaz, odpověď dostane `zpet` jako Dictionary. Pořadí odpovědí odpovídá pořadí dotazů.
func posli(dotaz: Dictionary, zpet := Callable()) -> void:
	if not bezi:
		if zpet.is_valid(): zpet.call({"ok": false, "chyba": "Počítač teď neodpovídá."})
		return
	_cislo += 1
	_cekaji[_cislo] = zpet
	var plny := dotaz.duplicate()
	plny["cislo"] = _cislo
	if not cas.is_empty(): plny["cas"] = cas
	_roura.store_line(JSON.stringify(plny))
	_roura.flush()


## Totéž pro `await`: var o: Dictionary = await most.zeptej_se({...})
func zeptej_se(dotaz: Dictionary) -> Dictionary:
	var schranka := [null]
	posli(dotaz, func(o: Dictionary) -> void: schranka[0] = o)
	while schranka[0] == null: await get_tree().process_frame
	return schranka[0]


func _cti() -> void:
	while true:
		var radek := _roura.get_line()
		if radek.is_empty():
			if _konci or _roura.get_error() != OK or not OS.is_process_running(_pid): break
			continue
		var data: Variant = JSON.parse_string(radek)
		if data is Dictionary: _prislo.call_deferred(data)
	if not _konci: _padl.call_deferred("Terminálová hra nečekaně skončila.")


func _prislo(o: Dictionary) -> void:
	if o.has("pripraveno"): return
	if o.has("stav"):
		stav = o.stav
		zmena.emit(stav)
	var cislo := 0 if o.get("cislo") == null else int(o.cislo)
	var zpet: Callable = _cekaji.get(cislo, Callable())
	_cekaji.erase(cislo)
	if zpet.is_valid(): zpet.call(o)
	var seznam: Array = o.get("udalosti", [])
	if not seznam.is_empty(): udalosti.emit(seznam)


func _padl(duvod: String) -> void:
	bezi = false
	var nedockali := _cekaji.values()
	_cekaji.clear()
	for zpet: Callable in nedockali:
		if zpet.is_valid(): zpet.call({"ok": false, "chyba": duvod})
	spadlo.emit(duvod)


func _exit_tree() -> void:
	_konci = true
	if bezi:
		_roura.store_line('{"co":"konec"}')
		_roura.flush()
		bezi = false
	if _vlakno and _vlakno.is_started(): _vlakno.wait_to_finish()
