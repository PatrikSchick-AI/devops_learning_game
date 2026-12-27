extends Control
## Průběh činnosti nad spodní lištou. Šířka roste s popiskem, střed drží.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

const VYSKA := 58.0

var popisek := ""
var podil := -1.0
var _sklo := Sklo.new(16.0)
var _label: Label


func _ready() -> void:
	add_child(_sklo)
	visible = false


func nastav(novy: String, kolik: float) -> void:
	if (kolik >= 0.0) != (podil >= 0.0):
		Styl.prolni(self, kolik >= 0.0)
	podil = minf(kolik, 1.0)
	if podil < 0.0:
		return
	queue_redraw()
	if novy == popisek:
		return
	popisek = novy
	if _label:
		_label.free()
	var sirka := minf(Styl.sirka_textu(popisek, 19), 640.0)
	_label = Styl.odstavec(popisek, sirka, 19, Styl.TEXT)
	add_child(_label)
	# Spodní hrana stojí, delší popisek panel zvýší nahoru.
	var dole := position + Vector2(size.x * 0.5, size.y)
	size = Vector2(maxf(sirka + 110.0, 380.0), VYSKA - 26.0 + _label.size.y)
	position = (dole - Vector2(size.x * 0.5, size.y)).round()
	_label.position = Vector2(20, 9)
	_sklo.umisti(Rect2(Vector2.ZERO, size))


func _draw() -> void:
	Styl.napis(self, Vector2(size.x - 20, 22), "%d %%" % roundi(podil * 100.0), Styl.tucne(), 18, Styl.TEXT, 1)
	var drazka := Rect2(20, size.y - 20, size.x - 40, 9)
	Styl.pilulka(self, drazka, 4, Color(0.62, 0.7, 0.8, 0.2))
	if podil > 0.0:
		Styl.pilulka(self, Rect2(drazka.position, Vector2(maxf(drazka.size.x * podil, 9.0), 9)), 4, Styl.MATA)
