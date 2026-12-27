extends MarginContainer
## Společný rám oken: nadpis, popis, křížek a místo na obsah. Používá ho panel i ranní report.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

signal zavreno

const OKRAJ := 24.0

var obsah := VBoxContainer.new()
var _hlava: Control
var _sirka: float


func _init(velikost: Vector2) -> void:
	custom_minimum_size = velikost
	_sirka = velikost.x - OKRAJ * 2.0
	for strana: String in ["left", "top", "right", "bottom"]:
		add_theme_constant_override("margin_" + strana, int(OKRAJ))
	Sklo.new(18.0).podloz(self)
	obsah.add_theme_constant_override("separation", 16)
	add_child(obsah)


func nadepis(titul: String, popis: String, ikona: String, barva: Color) -> void:
	if _hlava:
		obsah.remove_child(_hlava)
		_hlava.queue_free()
	_hlava = Control.new()
	_hlava.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var x := 46.0
	var t := Styl.odstavec(titul, _sirka - x - 110.0, 26, Styl.TEXT, Styl.tucne())
	t.position = Vector2(x, 0)
	_hlava.add_child(t)
	var y := t.size.y
	if popis:
		var p := Styl.odstavec(popis, _sirka - x - 110.0, 18, Styl.TLUMENY)
		p.position = Vector2(x, y + 2.0)
		_hlava.add_child(p)
		y += p.size.y + 2.0
	_hlava.custom_minimum_size = Vector2(_sirka, y + 14.0)
	_hlava.draw.connect(func() -> void:
		Styl.ikona(_hlava, ikona, Vector2(17, t.size.y * 0.5), 32.0, barva)
		_hlava.draw_line(Vector2(0, y + 14.0), Vector2(_sirka, y + 14.0), Styl.LINKA, 1.0))
	var k := BaseButton.new()
	k.name = "Zavrit"
	k.focus_mode = Control.FOCUS_NONE
	k.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	k.position = Vector2(_sirka - 92.0, 1)
	k.size = Vector2(92, 34)
	k.draw.connect(_kresli_krizek.bind(k))
	k.mouse_entered.connect(k.queue_redraw)
	k.mouse_exited.connect(k.queue_redraw)
	k.pressed.connect(func() -> void: zavreno.emit())
	_hlava.add_child(k)
	obsah.add_child(_hlava)
	obsah.move_child(_hlava, 0)


func _kresli_krizek(k: BaseButton) -> void:
	if k.is_hovered():
		Styl.pilulka(k, Rect2(Vector2.ZERO, k.size), 9, Color(1, 1, 1, 0.08))
	Styl.pilulka(k, Rect2(8, 5, 42, 24), 7, Color(0.06, 0.08, 0.1, 0.96), Color(0.82, 0.88, 0.95, 0.42), 1)
	Styl.napis(k, Vector2(29, 17), "Esc", Styl.tucne(), 15, Styl.TEXT, 0)
	var s := Vector2(71, 17)
	for d: Vector2 in [Vector2(6, 6), Vector2(6, -6)]:
		k.draw_line(s - d, s + d, Styl.TEXT, 2.2, true)
