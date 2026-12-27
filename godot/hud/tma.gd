extends Control
## Ztmavení na spánek: přes celý obraz, uprostřed velký čas a jedna věta.

const Styl := preload("res://hud/styl.gd")

var cas := "":
	set(v):
		cas = v
		queue_redraw()
## Ráno pod reportem už noční čas a věta nepatří, rozmazaně by prosvítaly.
var text_viditelny := true:
	set(v):
		text_viditelny = v
		_nastav(_sila)
var _sila := 0.0
var _cil := 0.0
var _tween: Tween
var _veta: Label


func _ready() -> void:
	visible = false


func ztmav(sila: float, doba: float) -> void:
	_cil = clampf(sila, 0.0, 1.0)
	if _cil > 0.0:
		text_viditelny = true
	if _tween:
		_tween.kill()
	visible = true
	# Slabé ztmavení je jen nálada, byt pod ním dál přijímá kliknutí.
	mouse_filter = Control.MOUSE_FILTER_STOP if zakryva() else Control.MOUSE_FILTER_IGNORE
	if doba <= 0.0:
		_nastav(_cil)
		return
	_tween = create_tween()
	_tween.tween_method(_nastav, _sila, _cil, doba).set_trans(Tween.TRANS_SINE)


func zakryva() -> bool:
	return _cil > 0.5


func napis(text: String) -> void:
	if _veta:
		_veta.queue_free()
		_veta = null
	if text:
		_veta = Styl.odstavec(text, 900.0, 26, Styl.TLUMENY)
		_veta.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		_veta.position = Vector2((size.x - 900.0) * 0.5, size.y * 0.5 + 66.0).round()
		add_child(_veta)
		_nastav(_sila)
		_veta.self_modulate.a = 0.0
		_veta.create_tween().tween_property(_veta, "self_modulate:a", 1.0, 0.5)


func _nastav(sila: float) -> void:
	_sila = sila
	visible = sila > 0.001
	if _veta:
		_veta.modulate.a = _sila_textu()
	queue_redraw()


## Text naběhne až ve tmě, přes prosvětlený byt by se nečetl.
func _sila_textu() -> float:
	return smoothstep(0.5, 0.9, _sila) if text_viditelny else 0.0


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color(0.016, 0.022, 0.034, _sila))
	Styl.napis(self, size * 0.5 - Vector2(0, 30), cas, Styl.tucne(), 150, Color(Styl.TEXT, _sila_textu()), 0)
