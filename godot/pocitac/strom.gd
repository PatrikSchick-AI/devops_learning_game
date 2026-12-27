extends Control
## Strom dovedností: větve vedle sebe, témata pod nimi, vpravo podrobnosti vybraného tématu.

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const DETAIL_S := 500.0
const HLAVA := 96.0
const VYSKA_TEMATU := 84.0
const ROZTEC := 112.0
const STAVY := {"ma": "Odemčeno", "zamceno": "Zamčeno", "priste": "Další kapitola"}

var _data: Dictionary = {}
var _vybrano := ""
var _tlacitka: Dictionary[String, Button] = {}
var _detail := Vzhled.sloupec(14)
var _posuvnik: ScrollContainer


func _init(data: Dictionary, vybrano: String) -> void:
	_data = data
	_vybrano = vybrano


func _ready() -> void:
	var karta := Vzhled.karta()
	karta.set_anchors_preset(PRESET_RIGHT_WIDE)
	karta.offset_left = -DETAIL_S
	_posuvnik = Vzhled.posuvnik(_detail)
	karta.add_child(_posuvnik)
	add_child(karta)
	for d: Dictionary in _data.dovednosti:
		var b := Vzhled.tlacitko("", vyber.bind(d.id), "Zalozka")
		b.draw.connect(_kresli_tema.bind(b, d))
		b.accessibility_name = "%s, %s" % [d.nazev, STAVY[d.stav]]
		add_child(b)
		_tlacitka[d.id] = b
	resized.connect(_rozmisti)
	_rozmisti()
	vyber(_vybrano if _tlacitka.has(_vybrano) else _data.dovednosti[0].id)


func vybrano() -> String:
	return _vybrano


func vezmi_fokus() -> void:
	_tlacitka[_vybrano].grab_focus()


func _sirka_vetve() -> float:
	return (size.x - DETAIL_S - 24.0) / _data.vetve.size()


func _rozmisti() -> void:
	var sirka := _sirka_vetve()
	for i in _data.vetve.size():
		var poradi := 0
		for d: Dictionary in _data.dovednosti:
			if d.vetev != _data.vetve[i].id: continue
			var b := _tlacitka[d.id]
			b.position = Vector2(i * sirka + 5.0, HLAVA + 62.0 + poradi * ROZTEC)
			b.size = Vector2(sirka - 10.0, VYSKA_TEMATU)
			poradi += 1
	queue_redraw()


func vyber(id: String) -> void:
	_vybrano = id
	for b: Button in _tlacitka.values(): b.queue_redraw()
	for d: Dictionary in _data.dovednosti:
		if d.id == id: _ukaz(d)


func _ukaz(d: Dictionary) -> void:
	Vzhled.smaz_deti(_detail)
	_posuvnik.scroll_vertical = 0
	var vetev := ""
	for v: Dictionary in _data.vetve:
		if v.id == d.vetev: vetev = "// %s: %s" % [v.nazev, (v.prinos as String).to_lower()]
	var hlava := Vzhled.sloupec(2)
	hlava.add_child(Vzhled.napis(vetev, "Znacka"))
	hlava.add_child(Vzhled.napis(d.nazev, "Nadpis"))
	var stav := Vzhled.napis(STAVY[d.stav])
	stav.add_theme_color_override("font_color", Styl.MATA if d.stav == "ma" else Styl.ZLUTA)
	hlava.add_child(stav)
	_detail.add_child(hlava)
	if d.stav == "zamceno": _detail.add_child(_v_karte("Rada", Vzhled.bohaty(d.jak, Styl.TEXT, "Jak ji odemknout:")))
	_detail.add_child(Vzhled.bohaty(d.co))
	if d.pozor: _detail.add_child(_v_karte("Hotovo", Vzhled.bohaty(d.pozor, Styl.TEXT, "Na co si dát pozor:")))
	for p: Dictionary in d.prikazy:
		var r := Vzhled.sloupec(0)
		r.add_child(Vzhled.kod(p.prikaz, Styl.MATA))
		r.add_child(Vzhled.napis(p.dela, "Drobny"))
		_detail.add_child(r)
	_detail.add_child(Vzhled.napis("Zdroje (otevřou se v prohlížeči)", "Titulek"))
	var zdroje := Vzhled.sloupec(4)
	for z: Dictionary in d.zdroje:
		var b := Vzhled.tlacitko(z.nazev, OS.shell_open.bind(z.adresa), "Radek")
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		b.tooltip_text = z.adresa
		b.add_theme_color_override("font_color", Vzhled.MODRA)
		zdroje.add_child(b)
	_detail.add_child(zdroje)


static func _v_karte(druh: String, obsah: Control) -> PanelContainer:
	var k := Vzhled.karta(druh)
	k.add_child(obsah)
	return k


# ---------------------------------------------------------------- kreslení

func _draw() -> void:
	var ma := 0
	for d: Dictionary in _data.dovednosti:
		if d.stav == "ma": ma += 1
	Styl.napis(self, Vector2(4, 20), "Odemčeno %d z %d." % [ma, _data.dovednosti.size()], Styl.tucne(), 21, Styl.TEXT)
	Styl.napis(self, Vector2(4, 50), "Téma se rozsvítí, teprve když ho ve hře opravdu použiješ.", Styl.pismo(), Vzhled.BEZNE, Styl.TLUMENY)
	var sirka := _sirka_vetve()
	for i in _data.vetve.size():
		var v: Dictionary = _data.vetve[i]
		var x: float = (i + 0.5) * sirka
		var sviti := false
		var y := HLAVA + 34.0
		for d: Dictionary in _data.dovednosti:
			if d.vetev != v.id: continue
			var b := _tlacitka[d.id]
			draw_line(Vector2(x, y), Vector2(x, b.position.y), Color(Styl.MATA, 0.6) if d.stav == "ma" else Styl.LINKA, 3.0)
			y = b.position.y + b.size.y
			sviti = sviti or d.stav == "ma"
		Styl.napis(self, Vector2(x, HLAVA + 14.0), v.nazev, Styl.tucne(), Vzhled.DROBNE, Styl.TEXT if sviti else Styl.TLUMENY, 0)


func _kresli_tema(b: Button, d: Dictionary) -> void:
	var ma: bool = d.stav == "ma"
	var vybrane: bool = d.id == _vybrano
	var obrys := Styl.MATA if ma or vybrane or b.is_hovered() or b.has_focus() else Color(0.82, 0.88, 0.95, 0.2)
	Styl.pilulka(b, Rect2(Vector2.ZERO, b.size), 11, Color(0.075, 0.13, 0.12) if ma else Color(0.05, 0.065, 0.085), obrys, 3 if vybrane or b.has_focus() else 2)
	var radky := _zalom(d.nazev, b.size.x - 14.0)
	var barva := Styl.TEXT if ma else Styl.TLUMENY if d.stav == "zamceno" else Color(Styl.TLUMENY, 0.6)
	for i in radky.size():
		Styl.napis(b, Vector2(b.size.x * 0.5, b.size.y * 0.5 + (i - (radky.size() - 1) * 0.5) * 22.0), radky[i], Styl.tucne() if ma else Styl.pismo(), Vzhled.DROBNE, barva, 0)


static func _zalom(text: String, sirka: float) -> PackedStringArray:
	var radky := PackedStringArray([""])
	for slovo in text.split(" "):
		var pokus := (radky[-1] + " " + slovo).strip_edges()
		if radky[-1] and Styl.tucne().get_string_size(pokus, HORIZONTAL_ALIGNMENT_LEFT, -1, Vzhled.DROBNE).x > sirka: radky.append(slovo)
		else: radky[-1] = pokus
	return radky
