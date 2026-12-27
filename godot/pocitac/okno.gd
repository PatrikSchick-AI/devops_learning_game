extends Control
## Okno na ploše počítače: sklo, titulek a místo na obsah.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const HLAVA := 40.0

var obsah := MarginContainer.new()
var titulek: Label
## Poznámka vpravo v titulku.
var poznamka: Label


func _init(nazev: String, vpravo := "", okraj := 14) -> void:
	var sklo := Sklo.new(14.0)
	sklo.nastav_parametr("nadech", Color(0.055, 0.071, 0.09, 0.88))
	sklo.set_anchors_preset(PRESET_FULL_RECT)
	add_child(sklo)
	var hlava := Vzhled.radek(16)
	hlava.set_anchors_preset(PRESET_TOP_WIDE)
	hlava.offset_left = 16
	hlava.offset_right = -16
	hlava.offset_bottom = HLAVA
	titulek = Vzhled.napis(nazev, "Titulek", false)
	titulek.size_flags_horizontal = SIZE_EXPAND_FILL
	titulek.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	poznamka = Vzhled.napis(vpravo, "Drobny", false)
	hlava.add_child(titulek)
	hlava.add_child(poznamka)
	add_child(hlava)
	obsah.set_anchors_preset(PRESET_FULL_RECT)
	obsah.offset_top = HLAVA
	for strana in ["left", "right", "top", "bottom"]: obsah.add_theme_constant_override("margin_" + strana, okraj)
	add_child(obsah)


func umisti(r: Rect2) -> void:
	position = r.position
	size = r.size


func _draw() -> void:
	draw_line(Vector2(1, HLAVA), Vector2(size.x - 1, HLAVA), Styl.LINKA, 1.0)
