extends Control
## ">_ localhost / Plzeň • Garsonka" vlevo dole.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

var _cas: float = 0.0
var _sviti: bool = true


func _ready() -> void:
	# Bez rámečku jen měkký tmavý podklad, aby text držel i na světlé podlaze.
	var sklo := Sklo.new(16.0)
	sklo.nastav_parametr("mekkost", 9.0)
	sklo.nastav_parametr("stin", 0.0)
	sklo.nastav_parametr("obrys", Color(0, 0, 0, 0))
	sklo.nastav_parametr("nadech", Color(0.04, 0.052, 0.066, 0.76))
	add_child(sklo)
	sklo.umisti(Rect2(Vector2.ZERO, size))


func _process(delta: float) -> void:
	_cas += delta
	var sviti := fmod(_cas, 1.1) < 0.65
	if sviti != _sviti:
		_sviti = sviti
		queue_redraw()


func _draw() -> void:
	var mono := Styl.pismo("jetbrains-mono", 700)
	var x := 18.0
	x += Styl.napis(self, Vector2(x, 24), ">", mono, 23, Styl.MATA)
	if _sviti:
		Styl.napis(self, Vector2(x, 24), "_", mono, 23, Styl.MATA)
	Styl.napis(self, Vector2(x + 28, 24), "localhost", mono, 23, Styl.TEXT)
	Styl.napis(self, Vector2(18, 52), "Plzeň • Garsonka", Styl.pismo("jetbrains-mono"), 17, Styl.TEXT)
