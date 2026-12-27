extends Control
## Bublina rozhovoru vpravo dole: text vypisovaný po písmenech a pod ním odpovědi na výběr.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")
const Seznam := preload("res://hud/seznam.gd")

signal dal
signal zvoleno(index: int)

## Rychlost výpisu v písmenech za sekundu.
@export var pismen_za_sekundu: float = 34.0

const SIRKA_TEXTU := 318.0
const VELIKOST := 21

var mluvci: String = ""
var otevreno := false
var _sklo: Sklo
var _text: Label
var _vypsano: float = 0.0
var _portret: String = ""
var _barva_jmena := Styl.ZLUTA
var _odpovedi := Seznam.new()
## Výška části s replikou; odpovědi jsou až pod ní.
var _vyska_repliky: float = 136.0
var _cas: float = 0.0


func _ready() -> void:
	_sklo = Sklo.new(18.0)
	add_child(_sklo)
	_text = Label.new()
	_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_text.clip_text = true  # výšku určuje rekni(), ne Label podle dočasné nulové šířky
	# Zalomení se spočítá z celého textu, slova pak při výpisu neskáčou na další řádek.
	_text.visible_characters_behavior = TextServer.VC_CHARS_AFTER_SHAPING
	_text.add_theme_font_override("font", Styl.pismo())
	_text.add_theme_font_size_override("font_size", VELIKOST)
	_text.add_theme_color_override("font_color", Styl.TEXT)
	_text.add_theme_constant_override("line_spacing", 1)
	_text.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_text)
	add_child(_odpovedi)
	_odpovedi.position.x = 16.0
	_odpovedi.potvrzeno.connect(_zvol)
	visible = false
	set_process(false)


func rekni(kdo: String, portret: String, text: String, barva_jmena: Color) -> void:
	mluvci = kdo
	_portret = portret
	_barva_jmena = barva_jmena
	_text.text = text
	_text.visible_characters = 0
	_vypsano = 0.0
	# Delší repliku panel vstřebá tím, že vyroste nahoru.
	var vyska_textu := Styl.pismo().get_multiline_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, SIRKA_TEXTU, VELIKOST).y
	_vyska_repliky = maxf(136.0, vyska_textu + 70.0)
	_text.position = Vector2(127, 45)
	_text.size = Vector2(SIRKA_TEXTU, _vyska_repliky - 52.0)
	otevreno = true
	volby([])
	Styl.prolni(self, true, 0.18)
	set_process(true)


## Odpovědi pod replikou, u každé může být tlumeně, co bude stát nebo přinese. Prázdné pole je schová.
func volby(moznosti: Array[String], napovedy: Array[String] = []) -> void:
	var radky: Array[Dictionary] = []
	for i in moznosti.size():
		radky.append({"klavesa": str(i + 1), "nadpis": moznosti[i], "podnadpis": napovedy[i] if i < napovedy.size() else ""})
	_odpovedi.napln(radky, size.x - 32.0)
	var vyska := _vyska_repliky
	if radky:
		_odpovedi.reset_size()
		_odpovedi.position.y = _vyska_repliky
		vyska += _odpovedi.size.y + 16.0
	offset_top = offset_bottom - vyska
	_sklo.umisti(Rect2(0, 0, size.x, vyska))
	queue_redraw()


func ma_volby() -> bool:
	return otevreno and _odpovedi.get_child_count() > 0


func skryj() -> void:
	otevreno = false
	Styl.prolni(self, false, 0.18)


## Dopíše zbytek repliky naráz.
func dopis() -> void:
	_text.visible_characters = -1
	queue_redraw()


## Klik nebo mezerník: poprvé dopíše text, podruhé posune rozhovor dál. S odpověďmi se čeká na volbu.
func pokracuj() -> void:
	if _text.visible_characters >= 0:
		dopis()
	elif not ma_volby():
		dal.emit()


## Vrátí true, když klávesa patřila odpovědím.
func klavesa(kod: Key, cislo: int) -> bool:
	if cislo >= 1 and cislo <= 4:
		_odpovedi.potvrd(cislo - 1)
		return true
	match kod:
		KEY_UP: _odpovedi.posun(-1)
		KEY_DOWN: _odpovedi.posun(1)
		KEY_ENTER, KEY_KP_ENTER: _odpovedi.potvrd()
		_: return false
	return true


func _zvol(index: int) -> void:
	dopis()
	volby([])
	zvoleno.emit(index)


func _gui_input(udalost: InputEvent) -> void:
	var tl := udalost as InputEventMouseButton
	if tl and tl.pressed and tl.button_index == MOUSE_BUTTON_LEFT and otevreno:
		pokracuj()


func _process(delta: float) -> void:
	_cas += delta
	if _text.visible_characters < 0:
		queue_redraw()
		set_process(otevreno)
		return
	_vypsano += delta * pismen_za_sekundu
	_text.visible_characters = int(_vypsano)
	if _vypsano >= _text.get_total_character_count():
		dopis()


func _draw() -> void:
	Styl.portret(self, _portret, Vector2(67, _vyska_repliky * 0.5), 50.0)
	Styl.napis(self, Vector2(127, 27), mluvci, Styl.tucne(), 23, _barva_jmena)
	if _text.visible_characters < 0 and not ma_volby():
		# Šipka napoví, že replika skončila a čeká se na hráče.
		var s := Vector2(size.x - 18, _vyska_repliky - 18 + sin(_cas * 4.0) * 2.0)
		var sipka := PackedVector2Array([s + Vector2(-6, -4), s + Vector2(6, -4), s + Vector2(0, 4), s + Vector2(-6, -4)])
		draw_colored_polygon(sipka.slice(0, 3), Styl.MATA)
		draw_polyline(sipka, Styl.MATA, 1.5, true)
