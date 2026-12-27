extends Control
## Ranní report noci. Data mají tvar, který vrací sleepNight v src/engine/night.js.

const Styl := preload("res://hud/styl.gd")
const Ram := preload("res://hud/ram.gd")
const Radek := preload("res://hud/radek.gd")
const Ekonomika := preload("res://hud/ekonomika.gd")

signal zavreno

const ROZMER := Vector2(1120, 720)
const SIRKA_UDALOSTI := 640.0
const SIRKA_TABULKY := 376.0
const DOBRE := Styl.MATA
const SPATNE := Color("ff8a80")

var otevreno := false
var _ram: Ram
var _posun: ScrollContainer


func _ready() -> void:
	# Sklo čte obraz pod sebou jednou za plátno; bez nové kopie by prosvítal nezatmavený byt.
	var kopie := BackBufferCopy.new()
	kopie.copy_mode = BackBufferCopy.COPY_MODE_VIEWPORT
	add_child(kopie)
	visible = false


func otevri(data: Dictionary) -> void:
	if _ram:
		remove_child(_ram)
		_ram.queue_free()
	_ram = Ram.new(ROZMER)
	_ram.zavreno.connect(zavri)
	add_child(_ram)
	_ram.set_anchors_and_offsets_preset(Control.PRESET_CENTER, Control.PRESET_MODE_MINSIZE)
	var spanek := str(data.get("slept", ""))
	_ram.nadepis("Noc po dni %d" % int(data.get("day", 0)), "Spánek %s" % spanek if spanek else "", "moon", Styl.MATA)

	var telo := HBoxContainer.new()
	telo.size_flags_vertical = Control.SIZE_EXPAND_FILL
	telo.add_theme_constant_override("separation", 40)
	_ram.obsah.add_child(telo)
	_posun = ScrollContainer.new()
	Styl.posuvnik(_posun)
	_posun.custom_minimum_size.x = SIRKA_UDALOSTI + 16.0
	telo.add_child(_posun)
	var udalosti := VBoxContainer.new()
	udalosti.add_theme_constant_override("separation", 16)
	_posun.add_child(udalosti)
	for u: Dictionary in data.get("events", []):
		udalosti.add_child(_udalost(u))
	if udalosti.get_child_count() == 0:
		udalosti.add_child(Styl.odstavec("V noci se nic nestalo.", SIRKA_UDALOSTI, 19, Styl.TLUMENY))
	telo.add_child(_tabulka(data))

	var dal := Radek.new({"klavesa": "E", "nadpis": "Začít den", "tucne": true}, 162.0)
	dal.name = "ZacitDen"
	dal.vybrany = true
	dal.size_flags_horizontal = Control.SIZE_SHRINK_END
	dal.pressed.connect(zavri)
	_ram.obsah.add_child(dal)
	otevreno = true
	Styl.prolni(self, true, 0.35)


func zavri() -> void:
	if otevreno:
		otevreno = false
		Styl.prolni(self, false, 0.25)
		zavreno.emit()


func klavesa(kod: Key) -> void:
	match kod:
		KEY_ESCAPE, KEY_ENTER, KEY_KP_ENTER, KEY_E, KEY_SPACE: zavri()
		KEY_UP: _posun.scroll_vertical -= 90
		KEY_DOWN: _posun.scroll_vertical += 90


func _udalost(u: Dictionary) -> Control:
	var ok: bool = u.get("ok", false)
	var r := Control.new()
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var x := 92.0
	var sirka := SIRKA_UDALOSTI - x
	var texty: Array[Label] = [Styl.odstavec(str(u.get("title", "")), sirka, 19, Styl.TEXT, Styl.tucne())]
	if u.get("text"):
		texty.append(Styl.odstavec(str(u["text"]), sirka, 17, Styl.TLUMENY))
	if ok and u.get("by"):
		texty.append(Styl.odstavec("Díky: %s" % u["by"], sirka, 17, DOBRE))
	var y := 0.0
	for t in texty:
		t.position = Vector2(x, y)
		y += t.size.y
		r.add_child(t)
	r.custom_minimum_size = Vector2(SIRKA_UDALOSTI, y)
	r.draw.connect(func() -> void:
		Styl.napis(r, Vector2(0, 13), str(u.get("time", "")), Styl.pismo("jetbrains-mono"), 17, Styl.TLUMENY)
		r.draw_circle(Vector2(73, 13), 6.0, DOBRE if ok else SPATNE, true, -1.0, true))
	return r


func _tabulka(d: Dictionary) -> Control:
	var zisk := int(d.get("profit", 0))
	var rucne := int(d.get("manual", 0))
	var ztraceno := int(d.get("lost", 0))
	var radky: Array[Array] = [
		["Zpracované požadavky", _cislo(d.get("requests", 0))],
		["Výpadky", _cislo(d.get("outages", 0))],
		["Vyřešilo se samo", _cislo(d.get("auto", 0))],
		["Ztracená data", "%s MB" % _cislo(ztraceno) if ztraceno else "0"],
		["Dostupnost", _procenta(float(d.get("availability", 0.0)))],
		["Nutné ruční zásahy", _cislo(rucne), SPATNE if rucne else DOBRE],
		["Ztráta" if zisk < 0 else "Zisk", "$%s" % _cislo(absi(zisk))],
	]
	var t := Control.new()
	t.custom_minimum_size.x = SIRKA_TABULKY
	t.mouse_filter = Control.MOUSE_FILTER_IGNORE
	t.draw.connect(func() -> void:
		for i in radky.size():
			var y := 20.0 + i * 44.0
			var barva: Color = radky[i][2] if radky[i].size() > 2 else Styl.TEXT
			Styl.napis(t, Vector2(0, y), radky[i][0], Styl.pismo(), 19, barva if radky[i].size() > 2 else Styl.TLUMENY)
			Styl.napis(t, Vector2(SIRKA_TABULKY, y), radky[i][1], Styl.tucne(), 20, barva, 1)
			t.draw_line(Vector2(0, y + 22), Vector2(SIRKA_TABULKY, y + 22), Styl.LINKA, 1.0))
	return t


func _cislo(n: Variant) -> String:
	return Ekonomika.castka(int(n))


## Nad 99 % rozhodují i tisíciny, jinak by výpadek na pár minut vypadal jako plná dostupnost.
func _procenta(p: float) -> String:
	var s := ("%.3f" if p > 99.0 else "%.1f") % p
	return s.rstrip("0").rstrip(".").replace(".", ",") + " %" if "." in s else s + " %"


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color(0.02, 0.027, 0.04, 0.6))
