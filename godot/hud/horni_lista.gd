extends Control
## Lišta nahoře uprostřed: den, čas, počasí a rychlost hry.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")
const Tlacitko := preload("res://hud/tlacitko_rychlosti.gd")

signal zvolena_rychlost(krok: int)

var den: String = "Pondělí"
var cislo_dne: int = 1
var cas: String = "19:42"
var teplota: int = 8
var rychlost: int = 1
var _tlacitka: Array[BaseButton] = []


func _ready() -> void:
	var sklo := Sklo.new(24.0)
	add_child(sklo)
	sklo.umisti(Rect2(Vector2.ZERO, size))
	var mista: Array[float] = [552.0, 604.0, 656.0, 712.0]
	for i in 4:
		var t := Tlacitko.new(i)
		add_child(t)
		t.position = Vector2(mista[i] - 24.0, 7)
		t.size = Vector2(48, 34)
		t.pressed.connect(func() -> void: zvolena_rychlost.emit(i))
		_tlacitka.append(t)
	nastav_rychlost(rychlost)


func nastav(stav: Dictionary) -> void:
	den = str(stav.get("den", den))
	cislo_dne = int(stav.get("cislo_dne", cislo_dne))
	teplota = roundi(float(stav.get("teplota", teplota)))
	if stav.has("hodiny"):
		cas = _cas_textem(stav["hodiny"])
	if stav.has("rychlost"):
		nastav_rychlost(int(stav["rychlost"]))
	queue_redraw()


func nastav_rychlost(krok: int) -> void:
	rychlost = clampi(krok, 0, 3)
	for i in _tlacitka.size():
		(_tlacitka[i] as Tlacitko).aktivni = i == rychlost


## Přijme hotový text "19:42" i desetinné hodiny (19.7).
func _cas_textem(hodiny: Variant) -> String:
	if hodiny is String:
		return hodiny
	var minuty := posmod(floori(float(hodiny) * 60.0 + 0.001), 24 * 60)
	@warning_ignore("integer_division")
	return "%02d:%02d" % [minuty / 60, minuty % 60]


func _draw() -> void:
	var y := size.y * 0.5
	Styl.ikona(self, "calendar", Vector2(38, y), 27.0, Styl.TEXT)
	Styl.napis(self, Vector2(154, y), "%s • Den %d" % [den, cislo_dne], Styl.pismo(), 23, Styl.TEXT, 0)
	Styl.napis(self, Vector2(312, y), cas, Styl.tucne(), 25, Styl.TEXT, 0)
	Styl.ikona(self, "cloud-rain", Vector2(410, y), 31.0, Color("cfe2f5"))
	Styl.napis(self, Vector2(465, y), "%d °C" % teplota, Styl.pismo(), 23, Styl.TEXT, 0)
	for x: float in [258.0, 367.0, 510.0]:
		draw_line(Vector2(x, 9), Vector2(x, size.y - 9), Color(0.82, 0.88, 0.95, 0.25), 1.0)
