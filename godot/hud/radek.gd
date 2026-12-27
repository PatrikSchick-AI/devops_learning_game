extends BaseButton
## Řádek, na který jde kliknout: odpověď v rozhovoru, činnost u věci, položka panelu i tlačítko v detailu.
## Výška vychází z textu, takže se dlouhý text zalomí a nikdy neořízne.

const Styl := preload("res://hud/styl.gd")

const OKRAJ := 12.0
const ZNAK := 28.0

var vybrany := false:
	set(v):
		vybrany = v
		queue_redraw()

var _klavesa: String
var _ikona: String
var _barva: Color
var _tlumeny: bool


## Klíče: nadpis, podnadpis, vpravo, klavesa, ikona, barva (ikony a textu vpravo), jde, tlumeny.
func _init(data: Dictionary, sirka: float) -> void:
	focus_mode = Control.FOCUS_NONE
	disabled = not data.get("jde", true)
	mouse_default_cursor_shape = Control.CURSOR_ARROW if disabled else Control.CURSOR_POINTING_HAND
	mouse_entered.connect(queue_redraw)
	mouse_exited.connect(queue_redraw)
	_klavesa = str(data.get("klavesa", ""))
	_ikona = str(data.get("ikona", ""))
	_barva = data.get("barva", Styl.MATA)
	_tlumeny = disabled or data.get("tlumeny", false)

	var x := OKRAJ + (ZNAK + 12.0 if _klavesa or _ikona else 2.0)
	var kraj := sirka - OKRAJ
	var texty: Array[Label] = []
	var vpravo := str(data.get("vpravo", ""))
	var pravy: Label
	var s := Styl.sirka_textu(vpravo, 16, Styl.tucne())
	if vpravo and s <= 118.0:
		pravy = Styl.odstavec(vpravo, s, 16, _barva, Styl.tucne())
		pravy.position.x = kraj - s
		add_child(pravy)
		kraj -= s + 12.0
	texty.append(Styl.odstavec(str(data.get("nadpis", "")), kraj - x, 19, Color(Styl.TEXT, 0.62) if _tlumeny else Styl.TEXT, Styl.tucne() if data.get("tucne", false) else Styl.pismo()))
	if data.get("podnadpis", ""):
		texty.append(Styl.odstavec(str(data["podnadpis"]), kraj - x, 16, Styl.JANTAR if disabled else Styl.TLUMENY))
	# Delší text by vpravo ukousl místo nadpisu, dostane proto vlastní řádek.
	if vpravo and not pravy:
		texty.append(Styl.odstavec(vpravo, kraj - x, 16, _barva, Styl.tucne()))
	var vyska := 0.0
	for t in texty:
		vyska += t.size.y
	var cela := maxf(vyska, maxf(ZNAK, pravy.size.y if pravy else 0.0)) + 18.0
	custom_minimum_size = Vector2(sirka, cela)
	var y := (cela - vyska) * 0.5
	for t in texty:
		t.position = Vector2(x, y)
		y += t.size.y
		add_child(t)
	if pravy:
		pravy.position.y = (cela - pravy.size.y) * 0.5


func _draw() -> void:
	var r := Rect2(Vector2.ZERO, size)
	if vybrany:
		Styl.pilulka(self, r, 10, Color(Styl.MATA, 0.1), Color(Styl.MATA, 0.85), 2)
	else:
		Styl.pilulka(self, r, 10, Color(1, 1, 1, 0.09 if is_hovered() and not disabled else 0.04), Styl.LINKA, 1)
	var znak := Rect2(OKRAJ, (size.y - ZNAK) * 0.5, ZNAK, ZNAK)
	if _klavesa:
		Styl.klavesa(self, znak, _klavesa, Color(Styl.TLUMENY, 0.6) if disabled else Styl.MATA)
	elif ResourceLoader.exists("res://ikony/%s.svg" % _ikona):
		Styl.ikona(self, _ikona, znak.get_center(), 27.0, Color(_barva, 0.55) if _tlumeny else _barva)
	elif _ikona:
		Styl.portret(self, _ikona, znak.get_center(), 14.0)
