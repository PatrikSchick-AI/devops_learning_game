extends Control
## Krátká oznámení pod kartou postavy, nejnovější dole. Nejvýš čtyři, pátá vytlačí nejstarší.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

const NEJVYS := 4
const MEZERA := 10.0
const BARVY := {"dobre": Styl.MATA, "spatne": Styl.CERVENA, "info": Color("cfe2f5"), "uroven": Styl.ZLUTA}

var _karty: Array[Control] = []


func pridej(text: String, druh: String) -> void:
	# Stejná hláška hned za sebou jen prodlouží tu, která už visí.
	if _karty and _karty.back().get_meta("text") == text:
		_karty.back().set_meta("zbyva", _doba(text))
		return
	var barva: Color = BARVY.get(druh, BARVY["info"])
	var k := Control.new()
	k.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var sklo := Sklo.new(14.0)
	k.add_child(sklo)
	var l := Styl.odstavec(text, size.x - 72.0, 18, Styl.TEXT, Styl.tucne() if druh == "uroven" else Styl.pismo())
	l.position = Vector2(54, 11)
	k.add_child(l)
	k.size = Vector2(size.x, maxf(l.size.y + 22.0, 46.0))
	sklo.umisti(Rect2(Vector2.ZERO, k.size))
	k.draw.connect(_kresli_znak.bind(k, druh, barva))
	k.set_meta("text", text)
	k.set_meta("zbyva", _doba(text))
	k.position.y = _vyska()
	add_child(k)
	_karty.append(k)
	k.visible = false
	Styl.prolni(k, true, 0.2)
	if _karty.size() > NEJVYS:
		_odeber(_karty[0])


## Zabraná plocha, ať se jí vyhnou popisky a nabídky u věcí.
func plocha() -> Rect2:
	return Rect2(global_position, Vector2(size.x, maxf(_vyska() - MEZERA, 0.0)))


func _doba(text: String) -> float:
	return 3.5 + text.length() * 0.05


func _vyska() -> float:
	var y := 0.0
	for k in _karty:
		y += k.size.y + MEZERA
	return y


func _odeber(k: Control) -> void:
	_karty.erase(k)
	Styl.prolni(k, false, 0.2)
	(k.get_meta("prolinani") as Tween).tween_callback(k.queue_free)


func _process(delta: float) -> void:
	var y := 0.0
	for k: Control in _karty.duplicate():
		k.position.y = lerpf(k.position.y, y, 1.0 - exp(-delta * 14.0))
		y += k.size.y + MEZERA
		k.set_meta("zbyva", float(k.get_meta("zbyva")) - delta)
		if float(k.get_meta("zbyva")) <= 0.0:
			_odeber(k)


func _kresli_znak(k: Control, druh: String, barva: Color) -> void:
	var s := Vector2(29, k.size.y * 0.5)
	if druh == "uroven":
		Styl.ikona(k, "star", s, 26.0, barva)
		return
	k.draw_circle(s, 12.0, Color(barva, 0.16), true, -1.0, true)
	k.draw_arc(s, 12.0, 0.0, TAU, 40, barva, 2.0, true)
	if druh == "dobre":
		k.draw_polyline(PackedVector2Array([s + Vector2(-5, 0.5), s + Vector2(-1.5, 4), s + Vector2(5.5, -4)]), barva, 2.4, true)
	else:
		Styl.napis(k, s, "!" if druh == "spatne" else "i", Styl.tucne(), 17, barva, 0)
