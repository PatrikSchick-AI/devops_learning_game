extends Control
## Bublina rozhovoru vpravo dole s textem vypisovaným po písmenech.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

## Rychlost výpisu v písmenech za sekundu.
@export var pismen_za_sekundu: float = 34.0

const SIRKA_TEXTU := 318.0
const VELIKOST := 21

var mluvci: String = ""
var _sklo: Sklo
var _text: Label
var _vypsano: float = 0.0
var _prolinani: Tween


func _ready() -> void:
	_sklo = Sklo.new(18.0)
	add_child(_sklo)
	_text = Label.new()
	_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	# Zalomení se spočítá z celého textu, slova pak při výpisu neskáčou na další řádek.
	_text.visible_characters_behavior = TextServer.VC_CHARS_AFTER_SHAPING
	_text.add_theme_font_override("font", Styl.pismo())
	_text.add_theme_font_size_override("font_size", VELIKOST)
	_text.add_theme_color_override("font_color", Styl.TEXT)
	_text.add_theme_constant_override("line_spacing", 1)
	_text.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_text)
	visible = false
	set_process(false)


func rekni(kdo: String, text: String) -> void:
	mluvci = kdo
	_text.text = text
	_text.visible_characters = 0
	_vypsano = 0.0
	# Delší repliku panel vstřebá tím, že vyroste nahoru.
	var vyska_textu := Styl.pismo().get_multiline_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, SIRKA_TEXTU, VELIKOST).y
	var vyska := maxf(136.0, vyska_textu + 70.0)
	offset_top = offset_bottom - vyska
	_sklo.umisti(Rect2(0, 0, size.x, vyska))
	_text.position = Vector2(127, 45)
	_text.size = Vector2(SIRKA_TEXTU, vyska - 52.0)
	if not visible:
		visible = true
		modulate.a = 0.0
	_prolni(1.0)
	set_process(true)
	queue_redraw()


func skryj() -> void:
	if visible:
		_prolni(0.0)
		_prolinani.tween_callback(hide)


## Dopíše zbytek repliky naráz.
func dopis() -> void:
	_text.visible_characters = -1
	set_process(false)


func _prolni(kam: float) -> void:
	if _prolinani:
		_prolinani.kill()
	_prolinani = create_tween()
	_prolinani.tween_property(self, "modulate:a", kam, 0.18)


func _process(delta: float) -> void:
	_vypsano += delta * pismen_za_sekundu
	_text.visible_characters = int(_vypsano)
	if _vypsano >= _text.get_total_character_count():
		dopis()


func _draw() -> void:
	Styl.portret(self, mluvci, Vector2(67, size.y * 0.5), 50.0)
	Styl.napis(self, Vector2(127, 27), mluvci, Styl.tucne(), 23, Styl.ZLUTA)
