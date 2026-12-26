extends Node
## Zkušební scéna pro focení HUD. Pozadí res://pozadi.png leží jen ve zkušebním projektu.
## Metody svetle/stavy/najeti/skryte volá nástroj foto.gd jako čtvrtý parametr.

const POZADI := "res://pozadi.png"
## Temena hlav na renderu 1672×940, ze kterého se fotí.
const HRAC := Vector2(955, 298)
const KAREL := Vector2(1430, 277)

@onready var _hud: CanvasLayer = $Hud
@onready var _pozadi: TextureRect = $Pozadi

var _znacky := true


func _ready() -> void:
	if ResourceLoader.exists(POZADI):
		_pozadi.texture = load(POZADI)
	_hud.nastav({"jmeno": "Patrik", "uroven": 1, "energie": 83, "hlad": 46, "nalada": 92, "stres": 12,
		"den": "Pondělí", "cislo_dne": 1, "hodiny": "19:42", "teplota": 8, "penize": 4850, "reputace": 0, "rychlost": 1})
	_hud.rekni("Karel", "Hele, mám pizzu. A takovou malou prosbu…")
	_hud.akce.connect(func(c: int) -> void: print("FOTO signál akce ", c))
	_hud.promluvit.connect(func() -> void: print("FOTO signál promluvit"))
	_hud.rychlost_zmenena.connect(func(k: int) -> void: print("FOTO signál rychlost ", k))


func _process(_delta: float) -> void:
	# Stejný přepočet jako roztažení TextureRect na pokrytí celé plochy.
	var plocha := _pozadi.size
	var puvodni := Vector2(1672, 940)
	var m := maxf(plocha.x / puvodni.x, plocha.y / puvodni.y)
	var roh := (plocha - puvodni * m) * 0.5
	_hud.znacky(roh + HRAC * m, roh + KAREL * m, _znacky)


## Bílé pozadí: nejhorší případ pro čitelnost.
func svetle() -> void:
	_pozadi.texture = null
	$Bila.visible = true


## Jiné hodnoty, pauza, dlouhá replika a velké částky.
func stavy() -> void:
	_hud.nastav({"energie": 0, "hlad": 100, "nalada": 3, "stres": 77, "hodiny": 2.62, "cislo_dne": 128,
		"den": "Čtvrtek", "teplota": -12, "penize": 12458900, "reputace": 1250, "rychlost": 0})
	_hud.rekni("Karel", "Čau, hele, otevírám si barber shop. Ty děláš něco s těma počítačema, ne? Potřeboval bych nějaký ten rezervační systém. To máš za odpoledne, ne?")
	_hud.get_node("Koren/Rozhovor").dopis()


## Najetí myší na třetí tlačítko.
func najeti() -> void:
	await get_tree().create_timer(0.2).timeout
	var t: Control = _hud.get_node("Koren/ListaAkci/Akce5")
	var u := InputEventMouseMotion.new()
	u.position = get_viewport().get_screen_transform() * t.get_global_rect().get_center()
	u.global_position = u.position
	Input.parse_input_event(u)


## Vyzkouší klávesy a výsledek vypíše; nakonec HUD skryje klávesou H.
func klavesy() -> void:
	await get_tree().create_timer(0.3).timeout
	for kod: Key in [KEY_1, KEY_8, KEY_KP_3, KEY_E, KEY_SPACE, KEY_SPACE, KEY_H]:
		var u := InputEventKey.new()
		u.physical_keycode = kod
		u.keycode = kod
		u.pressed = true
		Input.parse_input_event(u)
		await get_tree().process_frame
	print("FOTO po H viditelný HUD: ", _hud.visible)


## Poloprůhledná replika: ověří, že sklo respektuje modulate při prolínání.
func mizeni() -> void:
	await get_tree().create_timer(0.5).timeout
	var r: Control = _hud.get_node("Koren/Rozhovor")
	_hud.set_process(false)
	r.modulate.a = 0.35


## Klikne myší na 2×, na tlačítko Telefon a na výzvu u Karla.
func kliky() -> void:
	await get_tree().create_timer(0.3).timeout
	var cile: Array[Control] = [_hud.get_node("Koren/HorniLista").get_child(3), _hud.get_node("Koren/ListaAkci/Akce2"), _hud.get_node("Koren/Znacky/Vyzva")]
	for c in cile:
		var bod: Vector2 = get_viewport().get_screen_transform() * c.get_global_rect().get_center()
		var pohyb := InputEventMouseMotion.new()
		pohyb.position = bod
		pohyb.global_position = bod
		Input.parse_input_event(pohyb)
		await get_tree().process_frame
		for dolu: bool in [true, false]:
			var u := InputEventMouseButton.new()
			u.button_index = MOUSE_BUTTON_LEFT
			u.pressed = dolu
			u.position = bod
			u.global_position = bod
			Input.parse_input_event(u)
			await get_tree().process_frame
	_hud.skryj_rozhovor()
