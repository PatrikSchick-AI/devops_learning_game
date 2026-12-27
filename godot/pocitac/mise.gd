extends Control
## Panel mise: úvod, kroky, cíl, volby, pětistupňová nápověda, závěr a konec kapitoly.

## Dotaz pro hru (start, další mise, volba, nápověda).
signal prikaz(dotaz: Dictionary)
signal vloz(text: String)
signal spat

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const UVOD_HRY: Array[String] = [
	"Všechno děláš v terminálu. Příkazy jsou opravdové, servery za nimi simulované, takže nemůžeš nic rozbít.",
	"Nevíš? Bohouš radí na pět stupňů, od naťuknutí po celé řešení. Nic tě to nestojí.",
	"Hra se ukládá sama. Od počítače můžeš kdykoliv vstát a pak pokračovat.",
]

var _posuvnik: ScrollContainer
var _telo := Vzhled.sloupec(14)
var _mise: Dictionary = {}
var _penize := 0.0
## Které sbalené části má hráč otevřené. Překreslení by je jinak zavřelo.
var _otevrene: Dictionary[String, bool] = {}
## Kam po překreslení posunout: na nový krok, nebo na čerstvou nápovědu.
var _ukaz: Control


func _ready() -> void:
	_posuvnik = Vzhled.posuvnik(_telo)
	_posuvnik.set_anchors_preset(PRESET_FULL_RECT)
	add_child(_posuvnik)


func nastav(mise: Dictionary, penize: float) -> void:
	if mise == _mise and penize == _penize: return
	var pred := _mise
	_mise = mise
	_penize = penize
	_prekresli()
	var pred_krok: Dictionary = pred.get("ted") if pred.get("ted") else {}
	var krok: Dictionary = mise.get("ted") if mise.get("ted") else {}
	if pred.get("faze") != mise.faze or pred.get("id") != mise.get("id"): _posun_na(null)
	elif pred_krok.get("id") != krok.get("id") or pred_krok.get("stupen") != krok.get("stupen"): _posun_na(_ukaz)


func _posun_na(cil: Control) -> void:
	# Texty se zalomí až v rozložení, do té doby výšky neplatí.
	await get_tree().process_frame
	await get_tree().process_frame
	if cil == null: _posuvnik.scroll_vertical = 0
	elif is_instance_valid(cil) and cil.is_inside_tree():
		var nahore := cil.global_position.y - _telo.global_position.y
		# Vyšší část, než je okno, se ukáže od začátku.
		if cil.size.y > _posuvnik.size.y: _posuvnik.scroll_vertical = int(nahore)
		elif nahore < _posuvnik.scroll_vertical: _posuvnik.scroll_vertical = int(nahore)
		else: _posuvnik.scroll_vertical = maxi(_posuvnik.scroll_vertical, int(nahore + cil.size.y - _posuvnik.size.y + 28.0))


func _prekresli() -> void:
	Vzhled.smaz_deti(_telo)
	_ukaz = null
	match _mise.faze:
		"intro": _uvod()
		"run": _kroky()
		"done": _zaver()
		"free": _konec_kapitoly()


func _pridej(uzel: Control) -> void:
	_telo.add_child(uzel)


static func _cislo_mise(cislo: String) -> String:
	return "// boss" if cislo == "BOSS" else "// mise " + cislo


func _hlava() -> void:
	var nahore := Vzhled.radek()
	var znacka := Vzhled.napis(_cislo_mise(_mise.cislo), "Znacka", false)
	znacka.size_flags_horizontal = SIZE_EXPAND_FILL
	nahore.add_child(znacka)
	nahore.add_child(Vzhled.hvezdy(_mise.hvezdy))
	var hlava := Vzhled.sloupec(2)
	hlava.add_child(nahore)
	hlava.add_child(Vzhled.napis(_mise.nazev, "Nadpis"))
	_pridej(hlava)


# ---------------------------------------------------------------- úvod mise

func _uvod() -> void:
	var prvni: bool = _mise.id == "m1"
	_telo.add_theme_constant_override("separation", 20)
	var hlava := Vzhled.sloupec(4)
	hlava.add_child(Vzhled.napis("// hra o tom, jak přestat být potřeba" if prvni else _cislo_mise(_mise.cislo), "Znacka"))
	var nadpis := Vzhled.napis("Čím víc umíš, tím míň děláš" if prvni else _mise.nazev, "Nadpis")
	nadpis.add_theme_font_size_override("font_size", 52)
	hlava.add_child(nadpis)
	if prvni:
		var druhy := Vzhled.napis("Mise 01: %s" % _mise.nazev, "Podnadpis")
		druhy.add_theme_color_override("font_color", Styl.ZLUTA)
		druhy.add_theme_font_size_override("font_size", 24)
		hlava.add_child(druhy)
	_pridej(hlava)
	var text := Vzhled.sloupec(12)
	for odstavec: String in _mise.uvod: text.add_child(Vzhled.bohaty(odstavec, Styl.TEXT, "", 21))
	_pridej(text)
	if prvni:
		var karta := Vzhled.karta()
		var rady := Vzhled.sloupec(8)
		for veta in UVOD_HRY:
			var r := Vzhled.radek(12)
			var znak := Vzhled.napis("$", "Znacka", false)
			znak.size_flags_vertical = SIZE_SHRINK_BEGIN
			znak.add_theme_font_size_override("font_size", Vzhled.BEZNE)
			r.add_child(znak)
			r.add_child(Vzhled.napis(veta, "Tlumeny"))
			r.get_child(1).size_flags_horizontal = SIZE_EXPAND_FILL
			rady.add_child(r)
		karta.add_child(rady)
		_pridej(karta)
	_pridej(_hlavni_tlacitko("Začít" if prvni else "Jdu na to", {"co": "start"}, "Nebo napiš do terminálu `start`."))
	_pridej(Vzhled.napis("Za co jsou hvězdy", "Titulek"))
	_pridej(Vzhled.seznam_hvezd(_mise.hvezdy))
	if _penize != 300: _pridej(Vzhled.napis("Na účtu máš $%s." % Vzhled.cislo(_penize), "Tlumeny"))


func _hlavni_tlacitko(text: String, dotaz: Dictionary, poznamka: String) -> Control:
	var r := Vzhled.radek(16)
	r.add_child(Vzhled.tlacitko(text, prikaz.emit.bind(dotaz), "Hlavni"))
	var p := Vzhled.bohaty(poznamka, Styl.TLUMENY)
	p.size_flags_vertical = SIZE_SHRINK_CENTER
	r.add_child(p)
	return r


# ---------------------------------------------------------------- rozehraná mise

func _kroky() -> void:
	_telo.add_theme_constant_override("separation", 14)
	_hlava()
	if _mise.naposledy: _pridej(_v_karte("Hotovo", Vzhled.bohaty(_mise.naposledy, Styl.TEXT, "Hotovo:")))
	var kroky := Vzhled.sloupec(8)
	for i in _mise.kroky.size():
		var krok: Dictionary = _mise.kroky[i]
		match krok.stav:
			"ted": kroky.add_child(_krok_ted(i + 1, _mise.ted))
			"hotovo": kroky.add_child(_krok_hotovy(krok))
			_: kroky.add_child(_radek_kroku(str(i + 1), krok.nazev, Color(Styl.TLUMENY, 0.75)))
	_pridej(kroky)


static func _v_karte(druh: String, obsah: Control) -> PanelContainer:
	var k := Vzhled.karta(druh)
	k.add_child(obsah)
	return k


static func _radek_kroku(znak: String, nazev: String, barva: Color, ikona := "") -> HBoxContainer:
	var r := Vzhled.radek(12)
	var vlevo: Control
	if ikona:
		vlevo = Control.new()
		vlevo.custom_minimum_size.y = 24
		vlevo.draw.connect(func() -> void: Styl.ikona(vlevo, ikona, vlevo.size * 0.5, 22, Styl.MATA))
	else:
		vlevo = Vzhled.napis(znak, "Znacka", false)
		(vlevo as Label).add_theme_color_override("font_color", barva)
		(vlevo as Label).horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	vlevo.custom_minimum_size.x = 24
	r.add_child(vlevo)
	var l := Vzhled.napis(nazev)
	l.size_flags_horizontal = SIZE_EXPAND_FILL
	l.add_theme_color_override("font_color", barva)
	r.add_child(l)
	return r


func _krok_hotovy(krok: Dictionary) -> Control:
	var radek := _radek_kroku("", krok.nazev, Styl.TLUMENY, "square-check")
	if not krok.naucil: return radek
	return _sbalene("krok-" + krok.id, radek, Vzhled.bohaty(krok.naucil, Styl.TLUMENY))


## Řádek, který po kliknutí ukáže, co je pod ním.
func _sbalene(klic: String, hlava: Control, obsah: Control) -> Control:
	var v := Vzhled.sloupec(4)
	var odsazeni := MarginContainer.new()
	odsazeni.add_theme_constant_override("margin_left", 8)
	odsazeni.add_child(obsah)
	odsazeni.visible = _otevrene.get(klic, false)
	v.add_child(Vzhled.velke_tlacitko(hlava, func() -> void:
		odsazeni.visible = not odsazeni.visible
		_otevrene[klic] = odsazeni.visible, "Radek", Vector2(8, 5)))
	v.add_child(odsazeni)
	return v


func _krok_ted(poradi: int, ted: Dictionary) -> Control:
	var v := Vzhled.sloupec(12)
	var hlava := _radek_kroku(str(poradi), ted.nazev, Styl.MATA)
	(hlava.get_child(1) as Label).theme_type_variation = "Podnadpis"
	(hlava.get_child(1) as Label).add_theme_color_override("font_color", Styl.TEXT)
	v.add_child(hlava)
	v.add_child(Vzhled.bohaty(ted.cil))
	for i in ted.moznosti.size(): v.add_child(_volba(i + 1, ted.moznosti[i]))
	if ted.postrceni: v.add_child(_v_karte("Rada", Vzhled.bohaty(ted.postrceni)))
	for napoveda: Dictionary in ted.napovedy:
		var n := Vzhled.sloupec(2)
		n.add_child(Vzhled.napis(napoveda.nazev, "Znacka"))
		n.add_child(Vzhled.bohaty(napoveda.text, Color("d5dde5")))
		v.add_child(n)
		_ukaz = n
	if ted.reseni:
		var r := Vzhled.sloupec(8)
		r.add_child(Vzhled.napis("Celé řešení", "Znacka"))
		for i in ted.reseni.size(): r.add_child(_akce("%s-%d" % [ted.id, i], ted.reseni[i]))
		v.add_child(r)
		_ukaz = r
	if ted.stupen < ted.stupnu:
		var b := Vzhled.tlacitko("Další nápověda (%d/%d)" % [ted.stupen, ted.stupnu] if ted.stupen else "Poraď mi, Bohouši", prikaz.emit.bind({"co": "napoveda", "id": ted.id}))
		b.size_flags_horizontal = SIZE_SHRINK_BEGIN
		v.add_child(b)
		if ted.stupen: _ukaz = b
	var karta := _v_karte("Ted", v)
	if _ukaz == null: _ukaz = karta
	return karta


func _volba(poradi: int, m: Dictionary) -> Control:
	var obsah := Vzhled.sloupec(3)
	var hlava := Vzhled.radek()
	var nazev := Vzhled.napis("%d. %s" % [poradi, m.nazev])
	nazev.add_theme_font_override("font", Styl.tucne())
	nazev.size_flags_horizontal = SIZE_EXPAND_FILL
	hlava.add_child(nazev)
	var cena := Vzhled.napis("$%s" % Vzhled.cislo(m.cena) if m.cena else "zadarmo", "Znacka", false)
	cena.size_flags_vertical = SIZE_SHRINK_BEGIN
	hlava.add_child(cena)
	obsah.add_child(hlava)
	obsah.add_child(Vzhled.napis(m.text, "Tlumeny"))
	if m.ma: obsah.add_child(_v_karte("Hotovo", Vzhled.napis(m.vysledek)))
	elif not m.jde: obsah.add_child(Vzhled.napis("Na tohle teď nemáš peníze.", "Drobny"))
	var b := Vzhled.velke_tlacitko(obsah, prikaz.emit.bind({"co": "vyber", "id": m.id}))
	b.disabled = not m.jde
	b.accessibility_name = m.nazev
	return b


func _akce(klic: String, a: Dictionary) -> Control:
	var v := Vzhled.sloupec(5)
	var nahore := Vzhled.radek()
	nahore.add_child(Vzhled.kod(a.prikaz if a.prikaz else a.klavesy, Styl.MATA))
	if a.prikaz:
		var b := Vzhled.tlacitko("Vložit do terminálu", vloz.emit.bind(a.prikaz), "Male")
		b.size_flags_vertical = SIZE_SHRINK_BEGIN
		nahore.add_child(b)
	v.add_child(nahore)
	v.add_child(Vzhled.napis(a.proc, "Drobny"))
	if a.soubor:
		var popis := Vzhled.napis("Obsah souboru (v editoru ho vložíš tlačítkem)", "Drobny")
		popis.add_theme_color_override("font_color", Vzhled.MODRA)
		v.add_child(_sbalene("obsah-" + klic, popis, Vzhled.kod(a.obsah, Color("cdd6df"), 16)))
	var k := _v_karte("Karta", v)
	if a.hotovo: k.modulate.a = 0.55
	return k


# ---------------------------------------------------------------- závěr

func _zaver() -> void:
	_telo.add_theme_constant_override("separation", 14)
	_hlava()
	_pridej(Vzhled.bohaty(_mise.zaver, Styl.TEXT, "", 21))
	var r := Vzhled.radek(12)
	r.add_child(Vzhled.tlacitko(_mise.dalsi, prikaz.emit.bind({"co": "dalsi"}), "Hlavni"))
	r.add_child(Vzhled.tlacitko("Nejdřív spát", spat.emit))
	_pridej(r)
	_pridej(Vzhled.bohaty("V terminálu totéž udělá `dalsi` a `spat`.", Styl.TLUMENY))
	if _mise.naposledy: _pridej(_v_karte("Hotovo", Vzhled.bohaty(_mise.naposledy, Styl.TEXT, "Naposledy:")))
	_pridej(Vzhled.seznam_hvezd(_mise.hvezdy))
	if _mise.pribylo: _pridej(Vzhled.napis("Do stromu přibylo: %s." % ", ".join(_mise.pribylo), "Tlumeny"))


func _konec_kapitoly() -> void:
	_telo.add_theme_constant_override("separation", 14)
	var hlava := Vzhled.sloupec(2)
	hlava.add_child(Vzhled.napis("// konec první kapitoly", "Znacka"))
	hlava.add_child(Vzhled.napis(_mise.nazev, "Nadpis"))
	_pridej(hlava)
	_pridej(Vzhled.bohaty(_mise.text, Styl.TEXT, "", 21))
	var b := Vzhled.tlacitko("Jdu spát", spat.emit, "Hlavni")
	b.size_flags_horizontal = SIZE_SHRINK_BEGIN
	_pridej(b)
	_pridej(Vzhled.napis("Hvězdy %d z %d. V další kapitole čekají kontejnery, Kubernetes, CI/CD, cloud, monitoring a bezpečnost." % [_mise.hvezd, _mise.hvezd_celkem], "Tlumeny"))
	for jedna: Dictionary in _mise.zbyva:
		_pridej(Vzhled.napis(jedna.nazev, "Titulek"))
		_pridej(Vzhled.seznam_hvezd(jedna.hvezdy))
