extends Control
## Okno hlasitostí: tři posuvníky a vypnutí všeho zvuku. Jen ohlásí, co hráč nastavil, zvuk sám řídí jiná část hry.

const Styl := preload("res://hud/styl.gd")
const Ram := preload("res://hud/ram.gd")

signal zavreno
signal zmeneno(nastaveni: Dictionary)

const RADKY: Array[Array] = [["hudba", "Hudba"], ["prostredi", "Déšť, město a počítač"], ["zvuky", "Kroky, dveře a upozornění"]]
const SIRKA := 552.0
const VYSKA := 52.0
## Kde na řádku začíná a končí dráha posuvníku.
const DRAHA := Vector2(256, 462)
const KROK := 5

var otevreno := false
## Procenta podle klíčů z RADKY a k tomu vypnuto.
var _nastaveni := {}
## Řádek vybraný klávesami, za posuvníky je ještě tlačítko.
var _vybrany := 0
var _tazeny := -1
var _radky: Array[Control] = []


func _ready() -> void:
	var ram := Ram.new(size)
	add_child(ram)
	ram.zavreno.connect(zavri)
	ram.nadepis("Zvuk a hudba", "Nastavení zůstane i po dalším spuštění hry.", "volume-2", Styl.MATA)
	for i in RADKY.size() + 1:
		var r := Control.new()
		r.custom_minimum_size = Vector2(SIRKA, VYSKA)
		r.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
		r.mouse_force_pass_scroll_events = false
		r.draw.connect(_kresli.bind(i))
		r.gui_input.connect(_mys.bind(i))
		ram.obsah.add_child(r)
		_radky.append(r)
	visible = false


func otevri(nastaveni: Dictionary) -> void:
	_nastaveni = nastaveni.duplicate()
	if not otevreno:
		_vybrany = 0
		otevreno = true
		mouse_behavior_recursive = MOUSE_BEHAVIOR_INHERITED
		Styl.prolni(self, true)
	_prekresli()


func zavri() -> void:
	if not otevreno: return
	otevreno = false
	_tazeny = -1
	mouse_behavior_recursive = MOUSE_BEHAVIOR_DISABLED  # než okno zmizí, patří myš už tomu pod ním
	Styl.prolni(self, false)
	zavreno.emit()


func klavesa(kod: Key) -> bool:
	match kod:
		KEY_ESCAPE: zavri()
		KEY_UP, KEY_W: _vyber(_vybrany - 1)
		KEY_DOWN, KEY_S: _vyber(_vybrany + 1)
		KEY_LEFT, KEY_A: _posun(-KROK)
		KEY_RIGHT, KEY_D: _posun(KROK)
		KEY_ENTER, KEY_KP_ENTER, KEY_E, KEY_SPACE:
			if _vybrany == RADKY.size(): _prepni()
		_: return false
	return true


func _vyber(i: int) -> void:
	_vybrany = posmod(i, _radky.size())
	_prekresli()


func _posun(o: int) -> void:
	if _vybrany < RADKY.size(): _nastav(_vybrany, int(_nastaveni[RADKY[_vybrany][0]]) + o)


## Kdo hýbe hlasitostí, chce ji slyšet, takže tím vypnutý zvuk i zapne.
func _nastav(i: int, procent: int) -> void:
	var klic: String = RADKY[i][0]
	var nove := clampi(procent, 0, 100)
	if nove == _nastaveni[klic] and not _nastaveni.vypnuto: return
	_nastaveni[klic] = nove
	_nastaveni.vypnuto = false
	_ohlas()


func _prepni() -> void:
	_nastaveni.vypnuto = not _nastaveni.vypnuto
	_ohlas()


func _ohlas() -> void:
	_prekresli()
	zmeneno.emit(_nastaveni.duplicate())


func _mys(u: InputEvent, i: int) -> void:
	var tl := u as InputEventMouseButton
	if tl and tl.button_index == MOUSE_BUTTON_LEFT:
		_tazeny = i if tl.pressed and i < RADKY.size() else -1
		if tl.pressed: _vyber(i)
		if tl.pressed and i == RADKY.size(): _prepni()
	if _tazeny == i and u is InputEventMouse:
		_nastav(i, roundi(remap((u as InputEventMouse).position.x, DRAHA.x, DRAHA.y, 0.0, 100.0)))


func _prekresli() -> void:
	for r in _radky: r.queue_redraw()


func _kresli(i: int) -> void:
	if _nastaveni.is_empty(): return
	var r := _radky[i]
	var y := VYSKA * 0.5
	var vypnuto: bool = _nastaveni.vypnuto
	Styl.pilulka(r, Rect2(0, 0, SIRKA, VYSKA), 10, Color(1, 1, 1, 0.07 if i == _vybrany else 0.025), Color(Styl.MATA, 0.55) if i == _vybrany else Color.TRANSPARENT, 1 if i == _vybrany else 0)
	if i == RADKY.size():
		Styl.napis(r, Vector2(16, y), "Zapnout zvuk" if vypnuto else "Vypnout všechen zvuk", Styl.tucne(), 19, Styl.ZLUTA if vypnuto else Styl.TEXT)
		Styl.stitek(r, Rect2(SIRKA - 44, y - 14, 30, 28), "M", 16)
		return
	var barva := Styl.TLUMENY if vypnuto else Styl.MATA
	var procent: int = _nastaveni[RADKY[i][0]]
	var x := lerpf(DRAHA.x, DRAHA.y, procent / 100.0)
	Styl.napis(r, Vector2(16, y), RADKY[i][1], Styl.pismo(), 19, Styl.TLUMENY if vypnuto else Styl.TEXT)
	Styl.pilulka(r, Rect2(DRAHA.x, y - 3, DRAHA.y - DRAHA.x, 6), 3, Styl.LINKA)
	Styl.pilulka(r, Rect2(DRAHA.x, y - 3, x - DRAHA.x, 6), 3, barva)
	r.draw_circle(Vector2(x, y), 10.0, barva, true, -1.0, true)
	Styl.napis(r, Vector2(SIRKA - 14, y), "%d %%" % procent, Styl.tucne(), 18, Styl.TLUMENY if vypnuto else Styl.TEXT, 1)
