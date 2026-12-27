extends ScrollContainer
## Zprávy hráčů z #krypta-online, nejnovější dole.

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const BARVY: Array[Color] = [Styl.MATA, Vzhled.MODRA, Vzhled.FIALOVA, Styl.JANTAR]

var _zpravy: Array = []
var _telo := Vzhled.sloupec(12)


func _ready() -> void:
	horizontal_scroll_mode = SCROLL_MODE_DISABLED
	var m := MarginContainer.new()
	m.size_flags_horizontal = SIZE_EXPAND_FILL
	m.add_theme_constant_override("margin_right", 14)
	m.add_child(_telo)
	add_child(m)
	# Nová zpráva má být vidět hned. Výška obsahu je známá, teprve když se změní rozsah posuvníku.
	get_v_scroll_bar().changed.connect(func() -> void: scroll_vertical = int(get_v_scroll_bar().max_value))


func nastav(zpravy: Array) -> void:
	if zpravy == _zpravy: return
	_zpravy = zpravy
	Vzhled.smaz_deti(_telo)
	for z: Dictionary in zpravy: _telo.add_child(_zprava(z))
	if zpravy.is_empty(): _telo.add_child(Vzhled.napis("Zatím ticho.", "Tlumeny"))


static func _zprava(z: Dictionary) -> Control:
	var soucet := 0
	for znak: String in z.kdo: soucet += znak.unicode_at(0)
	var barva := BARVY[soucet % BARVY.size()]
	var r := Vzhled.radek(12)
	var tvar := Label.new()
	tvar.text = z.kdo[0]
	tvar.custom_minimum_size = Vector2(38, 38)
	tvar.size_flags_vertical = SIZE_SHRINK_BEGIN
	tvar.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	tvar.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	tvar.add_theme_font_override("font", Styl.tucne())
	tvar.add_theme_color_override("font_color", Vzhled.TMA)
	tvar.add_theme_stylebox_override("normal", Vzhled.ramecek(barva, Color.TRANSPARENT, 19, Vector2.ZERO))
	r.add_child(tvar)
	var v := Vzhled.sloupec(1)
	var hlava := Vzhled.radek(10)
	var kdo := Vzhled.napis(z.kdo, "", false)
	kdo.add_theme_font_override("font", Styl.tucne())
	hlava.add_child(kdo)
	hlava.add_child(Vzhled.napis(z.cas, "Drobny", false))
	v.add_child(hlava)
	v.add_child(Vzhled.bohaty(z.text, Color("d5dde5")))
	r.add_child(v)
	return r
