extends Control
## Karta aktivního úkolu. Výška roste s počtem a délkou kroků, prázdný titul ji schová.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

var _sklo := Sklo.new(14.0)
var _texty: Array[Label] = []
## Středy zaškrtávátek a jestli jsou hotová.
var _kroky: Array[Array] = []
var _linky: Array[float] = []


func _ready() -> void:
	add_child(_sklo)
	visible = false


func nastav(titul: String, kroky: Array[Dictionary], odmena: String) -> void:
	visible = titul != ""
	for t in _texty:
		t.queue_free()
	_texty.clear()
	_kroky.clear()
	_linky.clear()
	if not visible:
		return
	var y := 9.0 + _text(titul, Vector2(62, 9), 262.0, 23, Styl.ZLUTA, Styl.tucne()) + 4.0
	if kroky:
		_linky.append(y)
		y += 7.0
		for k in kroky:
			var hotovo: bool = k.get("hotovo", false)
			_kroky.append([y + 14.5, hotovo])
			y += _text(str(k.get("text", "")), Vector2(72, y), 252.0, 21, Styl.TLUMENY if hotovo else Styl.TEXT, Styl.pismo()) + 5.0
		y += 1.0
	if odmena:
		_linky.append(y)
		y += 7.0
		y += _text("Odměna: " + odmena, Vector2(31, y), 293.0, 19, Styl.TLUMENY, Styl.pismo("ibm-plex-sans", 400, 0.2)) + 7.0
	size.y = y
	_sklo.umisti(Rect2(Vector2.ZERO, size))
	queue_redraw()


func _text(obsah: String, kde: Vector2, sirka: float, velikost: int, barva: Color, font: Font) -> float:
	var l := Styl.odstavec(obsah, sirka, velikost, barva, font)
	l.position = kde
	add_child(l)
	_texty.append(l)
	return l.size.y


func _draw() -> void:
	Styl.ikona(self, "diamond", Vector2(34, 25), 31.0, Styl.JANTAR)
	for y in _linky:
		draw_line(Vector2(18, y), Vector2(size.x - 18, y), Styl.LINKA, 1.0)
	for k in _kroky:
		var r := Rect2(31, float(k[0]) - 9.5, 19, 19)
		if k[1]:
			Styl.pilulka(self, r, 4, Styl.MATA)
			var s := r.get_center()
			draw_polyline(PackedVector2Array([s + Vector2(-5, 0), s + Vector2(-1.5, 4), s + Vector2(5.5, -4)]), Color("0e1217"), 2.6, true)
		else:
			Styl.pilulka(self, r, 4, Color.TRANSPARENT, Styl.TEXT, 2)
