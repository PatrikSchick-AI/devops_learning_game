extends Control
## Značky ve světě: kosočtverec nad hráčem, vykřičník nad cílem úkolu a výzva "[E] Promluvit".
## Zadané body jsou temena hlav (u počítače horní hrana monitoru) v souřadnicích obrazovky HUD.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

@export var posun_kosoctverce := Vector2(0, -40)
@export var posun_vykricniku := Vector2(0, -8)
@export var posun_vyzvy := Vector2(165, 250)

## Nad kým je vykřičník: karel, pocitac nebo nic.
var cil: String = "karel"
## Najdou místo, kde výzva nezakryje karty rozhraní a vykřičník nezmizí pod kartou úkolu.
## Dodá je hud.gd, který karty zná.
var mimo_karty: Callable
var mimo_ukol: Callable
var _vidi: bool = false
var _text_vyzvy: String = "Promluvit"
## Kde výzva stojí; dokud ho hra nezadá, drží se u Karla.
var _misto_vyzvy := Vector2.INF
var _pocitac := Vector2.INF
var _hrac := Vector2.ZERO
var _karel := Vector2.ZERO
var _cas: float = 0.0
var _vyzva: Control
var _sklo: Sklo

signal stisknuta_vyzva


func _ready() -> void:
	_vyzva = Control.new()
	_vyzva.name = "Vyzva"
	_vyzva.size = Vector2(170, 48)
	_vyzva.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	_vyzva.draw.connect(_kresli_vyzvu)
	_vyzva.gui_input.connect(_klik)
	add_child(_vyzva)
	_sklo = Sklo.new(12.0)
	_vyzva.add_child(_sklo)
	_sklo.umisti(Rect2(Vector2.ZERO, _vyzva.size))
	visible = false


## Prázdný text výzvu schová.
func nastav_vyzvu(text: String, kde: Vector2) -> void:
	_misto_vyzvy = kde
	if text != _text_vyzvy:
		_text_vyzvy = text
		_vyzva.size.x = 58.0 + Styl.sirka_textu(text, 20, Styl.tucne()) + 20.0
		_sklo.umisti(Rect2(Vector2.ZERO, _vyzva.size))
		_vyzva.queue_redraw()
	_vyzva.visible = text != ""
	_umisti()


func ma_vyzvu() -> bool:
	return _vidi and _text_vyzvy != ""


func plocha_vyzvy() -> Rect2:
	return _vyzva.get_global_rect() if ma_vyzvu() else Rect2()


func nastav(hrac: Vector2, karel: Vector2, viditelne: bool, pocitac: Vector2) -> void:
	_hrac = hrac
	_karel = karel
	_pocitac = pocitac
	_vidi = viditelne
	visible = viditelne
	_umisti()


func _process(delta: float) -> void:
	_cas += delta
	if visible:
		_umisti()


func _umisti() -> void:
	# Výzva nesmí vyjet z obrazovky ani pod kartu, i když Karel stojí u kraje.
	var stred := _misto_vyzvy if _misto_vyzvy.is_finite() else _karel + posun_vyzvy
	_vyzva.position = mimo_karty.call(Rect2(stred - _vyzva.size * 0.5, _vyzva.size))
	queue_redraw()


func _klik(udalost: InputEvent) -> void:
	var tl := udalost as InputEventMouseButton
	if tl and tl.pressed and tl.button_index == MOUSE_BUTTON_LEFT:
		stisknuta_vyzva.emit()


func _kresli_vyzvu() -> void:
	var klavesa := Rect2(15, 8, 32, 32)
	Styl.pilulka(_vyzva, klavesa, 8, Color(Styl.MATA, 0.1), Styl.MATA, 2)
	Styl.napis(_vyzva, klavesa.get_center(), "E", Styl.tucne(), 20, Styl.MATA, 0)
	Styl.napis(_vyzva, Vector2(58, 24), _text_vyzvy, Styl.tucne(), 20, Styl.TEXT)


func _zare(stred: Vector2, polomer: float, barva: Color) -> void:
	for i in range(7, 0, -1):
		draw_circle(stred, polomer * i / 7.0, Color(barva, 0.028), true, -1.0, true)


func _draw() -> void:
	# Kosočtverec se vznáší a svítí; levá a pravá polovina mají jiný odstín, ať působí jako krystal.
	var k := _hrac + posun_kosoctverce + Vector2(0, sin(_cas * 2.4) * 5.0)
	_zare(k, 38.0, Styl.MATA)
	var h := k + Vector2(0, -21)
	var d := k + Vector2(0, 21)
	var l := k + Vector2(-15, 0)
	var p := k + Vector2(15, 0)
	# Tmavý lem drží tvar i na světlé zdi nebo v okně.
	draw_polyline(PackedVector2Array([h, p, d, l, h]), Color(0.02, 0.16, 0.11, 0.8), 5.0, true)
	draw_primitive(PackedVector2Array([h, d, l]), PackedColorArray([Color("a6f7d3")]), PackedVector2Array())
	draw_primitive(PackedVector2Array([h, p, d]), PackedColorArray([Color("63dcab")]), PackedVector2Array())
	draw_polyline(PackedVector2Array([h, p, d, l, h]), Color("c9ffe6"), 1.5, true)

	var nad := {"karel": _karel, "pocitac": _pocitac}.get(cil, Vector2.INF) as Vector2
	if not nad.is_finite():
		return
	var pul := Vector2(22, 34)
	var v: Vector2 = mimo_ukol.call(Rect2(nad + posun_vykricniku - pul, pul * 2.0)) + pul + Vector2(0, sin(_cas * 2.4 + 1.7) * 5.0)
	_zare(v, 40.0, Styl.JANTAR)
	var telo := PackedVector2Array([v + Vector2(-7.5, -24), v + Vector2(7.5, -24), v + Vector2(4, 8), v + Vector2(-4, 8)])
	var obrys := telo.duplicate()
	obrys.append(telo[0])
	draw_polyline(obrys, Color(0.16, 0.09, 0.0, 0.85), 5.0, true)
	draw_circle(v + Vector2(0, 19), 8.5, Color(0.16, 0.09, 0.0, 0.85), true, -1.0, true)
	draw_colored_polygon(telo, Color("ffd24a"))
	draw_polyline(obrys, Color("ffd24a"), 1.5, true)
	draw_circle(v + Vector2(0, 19), 6.0, Color("ffd24a"), true, -1.0, true)
