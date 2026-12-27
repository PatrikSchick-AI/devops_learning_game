extends Control
## Nenápadný název věci pod kurzorem.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

var text := ""
var _sklo := Sklo.new(10.0)
var _label: Label


func _ready() -> void:
	add_child(_sklo)
	visible = false


func ukaz(novy: String) -> void:
	if novy == text:
		return
	text = novy
	if _label:
		_label.free()
		_label = null
	if text:
		_label = Styl.odstavec(text, minf(Styl.sirka_textu(text, 18, Styl.tucne()), 340.0), 18, Styl.TEXT, Styl.tucne())
		_label.position = Vector2(14, 5)
		add_child(_label)
		size = _label.size + Vector2(28, 10)
		_sklo.umisti(Rect2(Vector2.ZERO, size))
