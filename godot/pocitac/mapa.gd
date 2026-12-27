extends Control
## Mapa provozu: hráči, load balancer a servery, mezi nimi pakety podle skutečného provozu.

signal server(jmeno: String)

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const VYSKA := 104.0
## Mezera mezi řadami serverů, vede v ní společný drát.
const ULICE := 26.0
const MEZERA := 12.0
const HRACI_S := 196.0
const LB_S := 190.0
const BARVY := {"ok": Styl.MATA, "bad": Vzhled.CHYBA, "down": Vzhled.CHYBA}


## Drát s pakety. Lomená čára, po které jedou čtverečky.
class Drat:
	var body: PackedVector2Array
	var sila: float
	var delka := 0.0

	func _init(b: PackedVector2Array, s: float) -> void:
		body = b
		sila = s
		for i in range(1, body.size()): delka += body[i].distance_to(body[i - 1])

	func misto(kde: float) -> Vector2:
		var zbyva := kde * delka
		for i in range(1, body.size()):
			var usek := body[i].distance_to(body[i - 1])
			if zbyva <= usek and usek > 0.0: return body[i - 1].lerp(body[i], zbyva / usek)
			zbyva -= usek
		return body[-1]


var _sit: Dictionary = {}
var _draty: Array[Drat] = []
var _uzly: Dictionary[String, Button] = {}
var _hraci := Rect2()
## Pakety se hýbou pořád, zbytek mapy stojí. Zvlášť se proto kreslí jen ony.
var _pakety := Control.new()
var _cas := 0.0


func _ready() -> void:
	mouse_filter = MOUSE_FILTER_PASS
	_pakety.set_anchors_preset(PRESET_FULL_RECT)
	_pakety.mouse_filter = MOUSE_FILTER_IGNORE
	_pakety.draw.connect(_kresli_pakety)
	add_child(_pakety)
	resized.connect(_rozmisti)


static func vyska(sit: Dictionary) -> float:
	return VYSKA if sit.servery.size() == 1 else 2.0 * VYSKA + ULICE


func nastav(sit: Dictionary) -> void:
	if sit == _sit: return
	_sit = sit
	_rozmisti()


func _process(delta: float) -> void:
	_cas += delta
	if is_visible_in_tree(): _pakety.queue_redraw()


func _rozmisti() -> void:
	if _sit.is_empty() or size.x < 10.0: return
	var lb: Dictionary = {}
	var hry: Array = []
	for s: Dictionary in _sit.servery:
		if s.druh == "lb": lb = s
		else: hry.append(s)
	var stred := vyska(_sit) * 0.5
	_hraci = Rect2(0, stred - VYSKA * 0.5, HRACI_S, VYSKA)
	var mista: Dictionary[String, Rect2] = {}
	# Servery stojí ve dvou řadách nad sebou. Co zbude z šířky, připadne na dráty, ať mapa s pár servery není namačkaná vlevo.
	var sloupcu := ceili(hry.size() / 2.0)
	var pevne := HRACI_S + (LB_S if lb else 0.0) + (sloupcu - 1) * MEZERA
	var dratu := 2.0 if lb else 1.0
	var sirka := minf(240.0, (size.x - pevne - dratu * 56.0) / sloupcu)
	var drat := minf(360.0, (size.x - pevne - sloupcu * sirka) / dratu)
	var vlevo := HRACI_S + drat
	if lb:
		mista[lb.jmeno] = Rect2(vlevo, stred - VYSKA * 0.5, LB_S, VYSKA)
		vlevo += LB_S + drat
	for i in hry.size(): mista[hry[i].jmeno] = Rect2(vlevo + floorf(i / 2.0) * (sirka + MEZERA), 0.0 if hry.size() == 1 and not lb else (i % 2) * (VYSKA + ULICE), sirka, VYSKA)
	_natahni_draty(lb, hry, mista, stred)
	_postav_uzly(mista)
	queue_redraw()


func _natahni_draty(lb: Dictionary, hry: Array, mista: Dictionary[String, Rect2], stred: float) -> void:
	_draty.clear()
	var zdroj := _hraci
	if lb:
		zdroj = mista[lb.jmeno]
		_draty.append(Drat.new([Vector2(_hraci.end.x, stred), Vector2(zdroj.position.x, stred)], minf(1.0, _sit.hraci / 4000.0 + 0.3) if lb.provoz else 0.0))
	for s: Dictionary in hry:
		var r := mista[s.jmeno]
		# Hráči, které DNS posílá rovnou na server, load balancer obcházejí.
		var primo: bool = _sit.vstup == s.jmeno
		var sila: float = maxf(s.cpu, 0.05) if s.provoz else 0.0
		var body: PackedVector2Array = [Vector2(zdroj.end.x, stred)]
		if absf(r.get_center().y - stred) < 2.0: body.append(Vector2(r.position.x, stred))
		else: body.append_array([Vector2(r.get_center().x, stred), Vector2(r.get_center().x, r.end.y if r.position.y < stred else r.position.y)])
		_draty.append(Drat.new(body, 0.0 if lb and primo else sila))
		if lb and primo:
			var y := r.get_center().y
			var x := _hraci.get_center().x
			_draty.append(Drat.new([Vector2(x, _hraci.position.y if y < stred else _hraci.end.y), Vector2(x, y), Vector2(r.position.x, y)], sila))


func _postav_uzly(mista: Dictionary[String, Rect2]) -> void:
	# Tlačítka zůstávají, dokud server existuje, ať se neztratí fokus ani bublina.
	for jmeno: String in _uzly.keys():
		if not mista.has(jmeno):
			_uzly[jmeno].queue_free()
			_uzly.erase(jmeno)
	for s: Dictionary in _sit.servery:
		if not _uzly.has(s.jmeno):
			var b := Vzhled.tlacitko("", server.emit.bind(s.jmeno), "Zalozka")
			b.draw.connect(_kresli_server.bind(b, s.jmeno))
			add_child(b)
			_uzly[s.jmeno] = b
		var u := _uzly[s.jmeno]
		u.position = mista[s.jmeno].position
		u.size = mista[s.jmeno].size
		u.tooltip_text = "%s · veřejná %s · vnitřní %s" % [s.jmeno, s.ip, s.vnitrni]
		u.accessibility_name = "%s, %s. Připravit přihlášení přes SSH." % [s.jmeno, s.popis]
		u.queue_redraw()


# ---------------------------------------------------------------- kreslení

func _draw() -> void:
	if _sit.is_empty(): return
	for d in _draty: draw_polyline(d.body, Color(Styl.MATA, 0.42) if d.sila > 0.0 else Color(0.82, 0.88, 0.95, 0.2), 3.0, true)
	var spatne: bool = _sit.ceka > 0
	Styl.pilulka(self, _hraci, 11, Color(Styl.CERVENA, 0.12) if spatne else Color(0.05, 0.065, 0.085, 0.95), Color(Vzhled.CHYBA, 0.8) if spatne else Color(Styl.MATA, 0.45), 2)
	var x := _hraci.position.x + 16.0
	var y := _hraci.position.y
	Styl.napis(self, Vector2(x, y + 21), "Hráči", Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY)
	Styl.napis(self, Vector2(x, y + 51), Vzhled.cislo(_sit.hraci), Styl.tucne(), 34, Styl.TEXT)
	var vzkaz := "%s se nedostane" % Vzhled.cislo(_sit.ceka) if spatne else "všichni hrají" if _sit.poptavka else "zatím nikdo"
	Styl.napis(self, Vector2(x, y + 83), vzkaz, Styl.pismo(), Vzhled.DROBNE, Vzhled.CHYBA if spatne else Styl.TLUMENY)


func _kresli_server(u: Button, jmeno: String) -> void:
	var s: Dictionary = {}
	for jeden: Dictionary in _sit.servery:
		if jeden.jmeno == jmeno: s = jeden
	if s.is_empty(): return
	var barva: Color = BARVY[s.stav]
	var r := Rect2(Vector2.ZERO, u.size)
	var vypln := Color(Styl.CERVENA, 0.14) if s.stav != "ok" else Color(0.05, 0.065, 0.085, 0.95)
	Styl.pilulka(u, r, 11, Color(0.05, 0.065, 0.085, 0.95))
	Styl.pilulka(u, r, 11, vypln, Styl.MATA if u.is_hovered() or u.has_focus() else Color(barva, 0.5), 3 if u.has_focus() else 2)
	var x := 13.0
	Styl.napis(u, Vector2(x, 19), s.jmeno, Vzhled.mono(700), Vzhled.DROBNE, Styl.TEXT)
	u.draw_circle(Vector2(r.size.x - 17.0, 19), 5.0, barva, true, -1.0, true)
	if s.druh == "lb":
		Styl.napis(u, Vector2(x, 48), "load balancer", Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY)
		Styl.napis(u, Vector2(x, 76), s.popis, Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY if s.popis == "rozděluje" else Vzhled.CHYBA)
		return
	Styl.napis(u, Vector2(x, 43), s.popis, Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY if s.stav == "ok" else Vzhled.CHYBA)
	_ukazatel(u, 67.0, "CPU", s.cpu, s.cpu > 0.95)
	_ukazatel(u, 88.0, "disk", s.disk / 100.0, s.disk > 85.0)


static func _ukazatel(u: Button, y: float, nazev: String, podil: float, horke: bool) -> void:
	Styl.napis(u, Vector2(13, y), nazev, Styl.pismo(), 16, Styl.TLUMENY)
	var r := Rect2(52, y - 4.0, u.size.x - 65.0, 8)
	Styl.pilulka(u, r, 4, Color(0.82, 0.88, 0.95, 0.14))
	var sirka := r.size.x * clampf(podil, 0.0, 1.0)
	if sirka >= 1.0: Styl.pilulka(u, Rect2(r.position, Vector2(maxf(sirka, 8.0), 8)), 4, Vzhled.CHYBA if horke else Styl.MATA)


func _kresli_pakety() -> void:
	for d in _draty:
		if d.sila <= 0.0: continue
		var kolik := clampi(roundi(d.sila * 5.0), 1, 5)
		var trva := 1.4 + (1.0 - minf(1.0, d.sila)) * 2.2
		for i in kolik:
			var p := d.misto(fposmod(_cas / trva + float(i) / kolik, 1.0))
			_pakety.draw_rect(Rect2(p - Vector2(4, 4), Vector2(8, 8)), Vzhled.CHYBA if d.sila > 1.0 else Styl.MATA)
