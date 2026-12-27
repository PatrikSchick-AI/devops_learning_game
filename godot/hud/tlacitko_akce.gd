extends BaseButton
## Jedno tlačítko spodní lišty; po najetí se zvedne a ukáže název.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

var cislo: int = 1
var nazev: String = ""
var ikona: String = ""
var barva: Color = Styl.MATA
var odznak: int = 0:
	set(v):
		odznak = v
		queue_redraw()

## Panel tohohle tlačítka je otevřený.
var aktivni: bool = false:
	set(v):
		aktivni = v
		queue_redraw()

var _sklo: Sklo
var _bublina: Sklo
var _zdvih: float = 0.0
## Zbytek probliknutí po stisku klávesy, aby bylo vidět, co se zmáčklo.
var _zablesk: float = 0.0


func _init() -> void:
	focus_mode = Control.FOCUS_NONE
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND


func _ready() -> void:
	_sklo = Sklo.new(15.0)
	_bublina = Sklo.new(10.0)
	add_child(_sklo)
	add_child(_bublina)
	_bublina.visible = false
	mouse_entered.connect(set_process.bind(true))
	mouse_exited.connect(set_process.bind(true))
	_usad()
	set_process(false)


func blikni() -> void:
	_zablesk = 1.0
	set_process(true)


func _process(delta: float) -> void:
	var cil := 1.0 if is_hovered() else 0.0
	_zdvih = move_toward(_zdvih, cil, delta * 7.0)
	_zablesk = move_toward(_zablesk, 0.0, delta * 3.0)
	_usad()
	queue_redraw()
	if _zdvih == cil and _zablesk == 0.0:
		set_process(false)


func _usad() -> void:
	_sklo.umisti(Rect2(Vector2(0, -6.0 * _zdvih), size))


func _draw() -> void:
	var y := -6.0 * _zdvih
	var sviti := 1.0 if aktivni else maxf(_zdvih, _zablesk)
	if sviti > 0.0:
		Styl.pilulka(self, Rect2(0, y, size.x, size.y), 15, Color(Styl.MATA, 0.08 * sviti), Color(Styl.MATA, 0.85 * sviti), 2)
	var stred := Vector2(size.x * 0.5, size.y * 0.44 + y)
	if ikona == "terminal":
		# Samotný znak by vypadal jako šipka; rámeček z něj dělá okno počítače.
		Styl.pilulka(self, Rect2(stred - Vector2(24, 19), Vector2(48, 38)), 7, Color(barva, 0.08), barva, 3)
		Styl.ikona(self, ikona, stred, 33.0, barva)
	else:
		Styl.ikona(self, ikona, stred, 47.0, barva)

	var stitek := Rect2(size.x * 0.5 - 15, size.y - 18 + y, 30, 25)
	Styl.pilulka(self, stitek, 7, Color(0.06, 0.08, 0.1, 0.96), Color(0.82, 0.88, 0.95, 0.42), 1)
	Styl.napis(self, stitek.get_center(), str(cislo), Styl.tucne(), 16, Styl.TEXT, 0)

	if odznak > 0:
		var s := Vector2(size.x - 13, 12 + y)
		draw_circle(s, 14.0, Color(0.05, 0.07, 0.09), true, -1.0, true)
		draw_circle(s, 12.5, Styl.CERVENA, true, -1.0, true)
		Styl.napis(self, s, str(odznak), Styl.tucne(), 17, Color.WHITE, 0)

	_bublina.visible = is_hovered()
	if is_hovered():
		var sirka := Styl.tucne().get_string_size(nazev, HORIZONTAL_ALIGNMENT_LEFT, -1, 18).x + 28.0
		var r := Rect2(size.x * 0.5 - sirka * 0.5, -52, sirka, 34)
		_bublina.umisti(r)
		Styl.napis(self, r.get_center(), nazev, Styl.tucne(), 18, Styl.TEXT, 0)
