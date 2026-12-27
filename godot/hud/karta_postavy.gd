extends Control
## Karta postavy vlevo nahoře: portrét, jméno, úroveň a čtyři ukazatele.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

const UKAZATELE: Array[Array] = [
	["energie", "Energie", "zap"],
	["hlad", "Hlad", "utensils"],
	["nalada", "Nálada", "smile"],
	["stres", "Stres", "activity"],
]

var jmeno: String = "Patrik"
var uroven: int = 1
var _cil: Dictionary = {"energie": 83.0, "hlad": 46.0, "nalada": 92.0, "stres": 12.0}
var _ted: Dictionary = _cil.duplicate()


func _ready() -> void:
	var sklo := Sklo.new(18.0)
	add_child(sklo)
	sklo.umisti(Rect2(68, 9, 374, 208))
	set_process(false)


## Klik vedle portrétu mimo sklo patří bytu.
func _has_point(bod: Vector2) -> bool:
	return Rect2(68, 9, 374, 208).has_point(bod) or bod.distance_to(Vector2(72, 72)) < 60.0


func nastav(stav: Dictionary) -> void:
	jmeno = str(stav.get("jmeno", jmeno))
	uroven = int(stav.get("uroven", uroven))
	for u in UKAZATELE:
		var klic: String = u[0]
		if stav.has(klic):
			_cil[klic] = clampf(float(stav[klic]), 0.0, 100.0)
	set_process(true)
	queue_redraw()


func _process(delta: float) -> void:
	var hotovo := true
	for klic: String in _cil:
		# Exponenciální doběh nezávislý na snímkové frekvenci.
		_ted[klic] = lerpf(_ted[klic], _cil[klic], 1.0 - exp(-delta * 7.0))
		if absf(_ted[klic] - _cil[klic]) > 0.05:
			hotovo = false
		else:
			_ted[klic] = _cil[klic]
	queue_redraw()
	if hotovo:
		set_process(false)


func _draw() -> void:
	Styl.portret(self, "patrik", Vector2(72, 72), 57.0)
	Styl.napis(self, Vector2(148, 35), jmeno, Styl.tucne(), 28, Styl.TEXT)
	Styl.napis(self, Vector2(151, 66), "Úroveň %d" % uroven, Styl.pismo(), 19, Styl.TEXT)
	draw_line(Vector2(146, 86), Vector2(428, 86), Styl.LINKA, 1.0)
	for i in UKAZATELE.size():
		var u := UKAZATELE[i]
		var y := 107.0 + i * 29.5
		var hodnota: float = _ted[u[0]]
		Styl.ikona(self, u[2], Vector2(147, y), 23.0, Styl.ZLUTA)
		Styl.napis(self, Vector2(170, y), u[1], Styl.pismo(), 19, Styl.TEXT)
		var drazka := Rect2(246, y - 6, 123, 12)
		Styl.pilulka(self, drazka, 6, Color(0.62, 0.7, 0.8, 0.2))
		var plna := drazka.size.x * hodnota / 100.0
		if plna > 0.5:
			Styl.pilulka(self, Rect2(drazka.position, Vector2(maxf(plna, 12.0), 12)), 6, Styl.MATA)
		Styl.napis(self, Vector2(430, y), "%d %%" % roundi(hodnota), Styl.tucne(), 18, Styl.TEXT, 1)
