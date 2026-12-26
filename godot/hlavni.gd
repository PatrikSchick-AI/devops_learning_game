extends Node3D
## Hlavní scéna: byt, město za oknem, čas a rozhraní.

const DNY: Array[String] = ["Pondělí", "Úterý", "Středa", "Čtvrtek", "Pátek", "Sobota", "Neděle"]
## Kolik herních minut uplyne za sekundu při základní rychlosti.
const MINUT_ZA_SEKUNDU := 1.0

@onready var byt: Byt = $Byt
@onready var kamera: Camera3D = $Kamera
@onready var zrcadlo: Zrcadlo = $Zrcadlo
@onready var sonda: ReflectionProbe = $Sonda

var minuty := 19 * 60 + 42.0
var den := 1
var rychlost := 1
var stav := {"jmeno": "Patrik", "uroven": 1, "energie": 83.0, "hlad": 46.0, "nalada": 92.0, "stres": 12.0, "teplota": 8, "penize": 4850, "reputace": 0}
var lampy_sviti := 1.0
var _lampy_cil := 1.0
var _posledni_minuta := -1
var _replika := 0
var hud: Node
var mesto: Node
var sklo: Node

const KAREL: Array[String] = [
	"Hele, mám pizzu. A takovou malou prosbu…",
	"Rezervace píšu do sešitu a ten sešit mi včera někdo polil. Nešlo by to nějak do počítače?",
	"Pohoda, najez se. Ale kdyby tě něco napadlo, pizza je dneska zadarmo.",
]


func _ready() -> void:
	mesto = _pridej("res://mesto/mesto.tscn")
	sklo = _pridej("res://mesto/sklo.tscn")
	var para := _pridej("res://zivot/para.tscn") as Node3D
	if para: para.position = Vector3(4.10, 0.755, -4.06)  # hrnek na psacím stole
	_pridej("res://zivot/prach.tscn")
	_pridej("res://zivot/ladeni.tscn")
	hud = _pridej("res://hud/hud.tscn")
	if hud:
		hud.connect("promluvit", _promluv)
		hud.connect("rychlost_zmenena", func(krok: int) -> void: rychlost = krok)
		_promluv()
	zrcadlo.material = byt.podlaha
	(byt.casti["obrazovka"].get_surface_override_material(0) as ShaderMaterial).set_shader_parameter("svit", 2.6)
	_cas(true)


func _pridej(cesta: String) -> Node:
	if not ResourceLoader.exists(cesta): return null
	var n: Node = (load(cesta) as PackedScene).instantiate()
	add_child(n)
	return n


func _process(delta: float) -> void:
	minuty += delta * MINUT_ZA_SEKUNDU * [0, 1, 4, 12][clampi(rychlost, 0, 3)]
	if minuty >= 1440.0:
		minuty -= 1440.0
		den += 1
	if not is_equal_approx(lampy_sviti, _lampy_cil): lampy_sviti = move_toward(lampy_sviti, _lampy_cil, delta * 4.0)
	_cas(false)
	zrcadlo.sleduj(kamera)
	if hud: hud.call("znacky", _na_obrazovce("hrac"), _na_obrazovce("karel"), true)


func _na_obrazovce(kdo: String) -> Vector2:
	return kamera.unproject_position(byt.hlava(kdo) + Vector3(0, 0.16, 0))


## Světlo z okna podle hodiny: ve dne šedé a silné, večer modré, v noci skoro žádné.
func _cas(hned: bool) -> void:
	var h := minuty / 60.0
	var d := clampf(sin((h - 6.0) / 13.0 * PI) * 1.6, 0.0, 1.0) if h > 6.0 and h < 19.0 else 0.0
	var soumrak := clampf(1.0 - absf(h - 19.2) / 3.0, 0.0, 1.0)
	var okno := Vector3(0.22, 0.24, 0.30) + Vector3(0.82, 0.80, 0.74) * soumrak + Vector3(21.0, 14.5, 9.0) * d
	RenderingServer.global_shader_parameter_set("svetlo_okno", okno)
	RenderingServer.global_shader_parameter_set("svetlo_lampy", Vector3.ONE * lampy_sviti)
	RenderingServer.global_shader_parameter_set("svetlo_chodba", Vector3.ONE)
	byt.sila_svetel("lampy", lampy_sviti)
	byt.sila_svetel("okno", (0.25 + soumrak * 0.75) * (1.0 - d))
	if hned or int(minuty) != _posledni_minuta:
		_posledni_minuta = int(minuty)
		if mesto and mesto.has_method("nastav_cas"): mesto.call("nastav_cas", h)
		if hud:
			var s := stav.duplicate()
			s.merge({"den": DNY[(den - 1) % 7], "cislo_dne": den, "hodiny": "%d:%02d" % [int(h), int(minuty) % 60], "rychlost": rychlost})
			hud.call("nastav", s)


func _promluv() -> void:
	hud.call("rekni", "Karel", KAREL[_replika % KAREL.size()])
	_replika += 1


func _unhandled_key_input(e: InputEvent) -> void:
	if not e.is_pressed() or e.is_echo(): return
	match (e as InputEventKey).keycode:
		KEY_L: _lampy_cil = 0.0 if _lampy_cil > 0.5 else 1.0
		KEY_N: minuty = fmod(minuty + 180.0, 1440.0)
		KEY_F11: DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN else DisplayServer.WINDOW_MODE_FULLSCREEN)
		KEY_ESCAPE: get_tree().quit()


## Pro focení: ustálený obraz bez pohybu času.
func na_fotku() -> void:
	rychlost = 0


func foto_zhasnuto() -> void:
	rychlost = 0
	_lampy_cil = 0.0


func foto_den() -> void:
	rychlost = 0
	minuty = 12 * 60 + 30.0
	_lampy_cil = 0.0
