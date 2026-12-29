extends Control
## Kurz krok za krokem: výběr témat, přehled lekcí, nebo výklad k lekci vedle terminálu. Texty i stav posílá most, tady se jen kreslí.

## Dotaz pro kurz (téma, lekce, postup, úkol znovu).
signal dotaz(d: Dictionary)
signal odkaz(adresa: String)

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const VYKLAD := 20
const PRIKAZ := 21
## Širší sloupec s kousky příkazu by nenechal místo na vysvětlení.
const KOD_NEJVIC := 250.0
const JAK := "Vlevo terminál, vpravo výklad. Každý krok řekne, co a proč, ukáže příkaz a potom vysvětlí, co ti terminál vypsal. Na konci lekce si to zkusíš bez nápovědy."

var _posuvnik: ScrollContainer
var _telo := Vzhled.sloupec(16)
var _stav: Dictionary = {}
var _otevrene: Dictionary[String, bool] = {}
var _rada: Control
var _soubor: Control


func _ready() -> void:
	_posuvnik = Vzhled.posuvnik(_telo)
	_posuvnik.set_anchors_preset(PRESET_FULL_RECT)
	add_child(_posuvnik)


func nastav(stav: Dictionary) -> void:
	var bez_terminalu := stav.duplicate()
	bez_terminalu.erase("terminal")
	bez_terminalu["pise"] = bez_terminalu.editor != null
	bez_terminalu.erase("editor")
	if bez_terminalu == _stav: return
	var pred := _stav
	_stav = bez_terminalu
	Styl.smaz_deti(_telo)
	_rada = null
	_soubor = null
	if _stav.otevreno: _lekce()
	elif _stav.tema: _prehled()
	else: _temata()
	if pred.is_empty() or _kde(pred) != _kde(_stav): Vzhled.posun_na(_posuvnik, _telo, null)
	elif _soubor and _stav.pise and not pred.pise: Vzhled.posun_na(_posuvnik, _telo, _soubor)  # v editoru se opisuje, tak ať je to vidět
	elif _rada and pred.rada != _stav.rada: Vzhled.posun_na(_posuvnik, _telo, _rada)


## Když se tohle změní, je na obrazovce něco jiného a čte se zase odshora.
static func _kde(stav: Dictionary) -> Array:
	return [stav.otevreno, stav.tema, stav.ted.id, _poradi(stav)]


static func _poradi(stav: Dictionary) -> int:
	return stav.kroky.filter(func(k: Dictionary) -> bool: return k.stav == "hotovo").size()


func _pridej(uzel: Control) -> void:
	_telo.add_child(uzel)


## Dokud je otevřený editor, jde jen číst a otvírat odkazy, jinak by zmizel rozepsaný text.
func _tlacitko(text: String, d: Dictionary, druh := "") -> Button:
	var b := Vzhled.tlacitko(text, dotaz.emit.bind(d), druh)
	b.disabled = _stav.pise and d.co != "postup"
	b.size_flags_vertical = SIZE_SHRINK_CENTER
	return b


func _dokumentace(o: Dictionary, uvod := "Dokumentace: ") -> Button:
	return Vzhled.odkaz(uvod + str(o.nazev), o.adresa, odkaz.emit.bind(o.adresa))


# ---------------------------------------------------------------- témata a přehled lekcí

func _hlava(nadpis: String, poznamka: String) -> void:
	var hlava := Vzhled.sloupec(4)
	hlava.add_child(Vzhled.napis(nadpis, "Nadpis"))
	hlava.add_child(Vzhled.napis(JAK))
	hlava.add_child(Vzhled.napis(poznamka + " Rozehrané mise zůstanou, jak jsou.", "Tlumeny"))
	_pridej(hlava)


func _temata() -> void:
	_hlava("Kurz krok za krokem", "Všechno je simulované.")
	for t: Dictionary in _stav.temata: _pridej(_radek_tematu(t))


func _radek_tematu(t: Dictionary) -> Control:
	var hotovo: bool = t.hotovo == t.celkem
	var stav := "Hotové lekce: %d z %d." % [t.hotovo, t.celkem]
	if t.rozdelana: stav += " Rozdělaná je %d: %s." % [t.rozdelana.cislo, t.rozdelana.nazev]
	var tlacitko := _tlacitko("Otevřít téma", {"co": "tema", "id": t.id}, "Hlavni" if t.rozdelana else "")
	tlacitko.accessibility_name = "Otevřít téma %s" % t.nazev
	return _polozka("%d/%d" % [t.hotovo, t.celkem], t.nazev, t.popis, Vzhled.napis(stav, "Drobny"), tlacitko, hotovo, t.rozdelana != null)


func _prehled() -> void:
	var zpet := _tlacitko("Výběr témat", {"co": "temata"}, "Male")
	zpet.size_flags_horizontal = SIZE_SHRINK_BEGIN
	_pridej(zpet)
	_hlava(_stav.nazev, _stav.uvod)
	var r := Vzhled.radek(18)
	var lekce := Vzhled.sloupec(8)
	lekce.size_flags_stretch_ratio = 2.2
	for l: Dictionary in _stav.lekce: lekce.add_child(_radek_lekce(l))
	r.add_child(lekce)
	var zdroje := Vzhled.sloupec(4)
	zdroje.add_child(Vzhled.napis("Celá dokumentace", "Podnadpis"))
	zdroje.add_child(Vzhled.napis("Otevře se v prohlížeči, hra počká.", "Drobny"))
	for z: Dictionary in _stav.zdroje: zdroje.add_child(_dokumentace(z, ""))
	var karta := Vzhled.v_karte("Karta", zdroje)
	karta.size_flags_vertical = SIZE_SHRINK_BEGIN
	r.add_child(karta)
	_pridej(r)


func _radek_lekce(l: Dictionary) -> Control:
	var hotovo: Label = null
	if l.stav == "hotovo": hotovo = Vzhled.napis("Hotovo, úkol na konci s ukázaným postupem." if l.s_postupem else "Hotovo.", "Drobny")
	var tlacitko: Button
	if l.stav == "ted": tlacitko = _tlacitko("Pokračovat" if _stav.zacato else "Začít", {"co": "pokracuj"}, "Hlavni")
	else: tlacitko = _tlacitko("Projít znovu" if l.stav == "hotovo" else "Začít" if l.dalsi else "Otevřít", {"co": "lekce", "id": l.id}, "Hlavni" if l.dalsi else "")
	return _polozka(str(int(l.cislo)), l.nazev, l.popis, hotovo, tlacitko, l.stav == "hotovo", l.stav == "ted")


## Jeden řádek seznamu: číslo, název s popisem a tlačítko.
func _polozka(znak: String, nazev: String, popis: String, pod: Label, tlacitko: Button, hotovo: bool, ted: bool) -> Control:
	var r := Vzhled.radek(16)
	var cislo := Vzhled.napis(znak, "Nadpis", false)
	cislo.custom_minimum_size.x = 30
	cislo.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	cislo.add_theme_color_override("font_color", Styl.MATA if hotovo or ted else Styl.TLUMENY)
	r.add_child(cislo)
	var text := Vzhled.sloupec(0)
	text.add_child(Vzhled.napis(nazev, "Podnadpis"))
	text.add_child(Vzhled.napis(popis, "Tlumeny"))
	if pod:
		if hotovo: pod.add_theme_color_override("font_color", Styl.MATA)
		text.add_child(pod)
	r.add_child(text)
	r.add_child(tlacitko)
	return Vzhled.v_karte("Ted" if ted else "Karta", r)


# ---------------------------------------------------------------- lekce

func _lekce() -> void:
	var hlava := Vzhled.sloupec(2)
	var nahore := Vzhled.radek(6)
	var znacka := Vzhled.napis("// %s, lekce %d z %d" % [_stav.nazev, _stav.ted.cislo, _stav.lekce.size()], "Znacka", false)
	znacka.size_flags_horizontal = SIZE_EXPAND_FILL
	nahore.add_child(znacka)
	nahore.add_child(_tlacitko("Přehled lekcí", {"co": "tema", "id": _stav.tema}, "Male"))
	nahore.add_child(_tlacitko("Od začátku", {"co": "lekce", "id": _stav.ted.id}, "Male"))
	hlava.add_child(nahore)
	hlava.add_child(Vzhled.napis(_stav.ted.nazev, "Nadpis"))
	_pridej(hlava)
	var hotovych := _poradi(_stav)
	if hotovych == 0: _pridej(Vzhled.v_karte("Karta", Vzhled.bohaty(_stav.ted.pripraveno, Styl.TEXT, "Co máš připravené:")))
	if _stav.prave: _pridej(_co_vidis())
	_pridej(Vzhled.v_karte("Ted", _krok(_stav.krok) if _stav.krok else _hotova()))
	_pridej(_vsechny_kroky(hotovych))


func _co_vidis() -> Control:
	var v := Vzhled.sloupec(6)
	v.add_child(Vzhled.napis("Co právě vidíš", "Znacka"))
	for k: Dictionary in _stav.prave:
		if _stav.prave.size() > 1: v.add_child(Vzhled.napis(k.nazev, "Podnadpis"))
		if k.vysledek: v.add_child(Vzhled.bohaty(k.vysledek, Styl.TEXT, "", VYKLAD))
		v.add_child(_dokumentace(k.odkaz))
	return Vzhled.v_karte("Hotovo", v)


func _krok(k: Dictionary) -> Control:
	var v := Vzhled.sloupec(12)
	var nadpis := Vzhled.napis(k.nazev, "Nadpis")
	nadpis.add_theme_font_size_override("font_size", 24)
	v.add_child(nadpis)
	v.add_child(Vzhled.bohaty(k.proc, Styl.TEXT, "", VYKLAD))
	if k.jinde: v.add_child(Vzhled.v_karte("Rada", Vzhled.bohaty(k.jinde)))
	if k.prikaz:
		v.add_child(Vzhled.napis("Napiš do terminálu", "Titulek"))
		v.add_child(Vzhled.v_karte("Prikaz", Vzhled.kod(k.prikaz, Styl.MATA, PRIKAZ)))
		v.add_child(_rozpis(k.casti))
	for veta: String in k.potom: v.add_child(_odrazka(veta))
	if k.soubor:
		v.add_child(Vzhled.napis("Obsah souboru %s" % k.soubor.cesta, "Titulek"))
		_soubor = Vzhled.v_karte("Karta", Vzhled.kod(k.soubor.text, Color("cdd6df"), 18))
		v.add_child(_soubor)
	if k.ukoly: _ukol(v, k)
	if _stav.rada:
		_rada = Vzhled.v_karte("Rada", Vzhled.bohaty(_stav.rada, Styl.TEXT, "Co se stalo:", VYKLAD))
		v.add_child(_rada)
	if k.hotovo_az: v.add_child(Vzhled.bohaty("Hotovo, až: %s." % k.hotovo_az, Styl.TLUMENY))
	v.add_child(_dokumentace(k.odkaz))
	return v


## Příkaz po kouscích: vlevo co je napsané, vpravo co to znamená.
func _rozpis(casti: Array) -> Control:
	var v := Vzhled.sloupec(5)
	var sirka := 0.0
	for c: Dictionary in casti: sirka = maxf(sirka, Vzhled.mono().get_string_size(c.kod, HORIZONTAL_ALIGNMENT_LEFT, -1, Vzhled.DROBNE).x + 4.0)
	for c: Dictionary in casti:
		var r := Vzhled.radek(16)
		var kod := Vzhled.kod(c.kod, Styl.MATA)
		kod.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
		kod.size_flags_horizontal = SIZE_FILL
		kod.custom_minimum_size.x = minf(sirka, KOD_NEJVIC)
		r.add_child(kod)
		r.add_child(Vzhled.bohaty(c.text, Color("cdd6df")))
		v.add_child(r)
	return v


func _odrazka(text: String) -> Control:
	var r := Vzhled.radek(10)
	var znak := Vzhled.napis("•", "", false)
	znak.add_theme_color_override("font_color", Styl.MATA)
	znak.size_flags_vertical = SIZE_SHRINK_BEGIN
	r.add_child(znak)
	r.add_child(Vzhled.bohaty(text))
	return r


func _ukol(v: Control, k: Dictionary) -> void:
	for u: Dictionary in k.ukoly:
		var r := Vzhled.radek(12)
		var ikona := Control.new()
		ikona.custom_minimum_size = Vector2(24, 26)
		ikona.draw.connect(func() -> void: Styl.ikona(ikona, "square-check" if u.ma else "square", Vector2(12, 14), 22, Styl.MATA if u.ma else Styl.TLUMENY))
		r.add_child(ikona)
		r.add_child(Vzhled.bohaty(u.text, Styl.MATA if u.ma else Styl.TEXT, "", VYKLAD))
		v.add_child(r)
	if k.postup:
		v.add_child(Vzhled.napis("Postup", "Znacka"))
		for p: Dictionary in k.postup:
			var radky: PackedStringArray = (p.text as String).split("\n", true, 1)
			var jeden := Vzhled.sloupec(4)
			jeden.add_child(Vzhled.kod(p.kod, Styl.MATA, 18))
			jeden.add_child(Vzhled.bohaty(radky[0], Styl.TLUMENY))
			if radky.size() > 1: jeden.add_child(Vzhled.kod(radky[1], Color("cdd6df")))
			v.add_child(Vzhled.v_karte("Karta", jeden))
	var tlacitka := Vzhled.radek(10)
	if not k.postup: tlacitka.add_child(_tlacitko("Ukaž mi postup", {"co": "postup"}))
	tlacitka.add_child(_tlacitko("Začít úkol znovu", {"co": "ukol_znovu"}))
	v.add_child(tlacitka)
	if k.postup: v.add_child(Vzhled.napis("U lekce zůstane poznámka, že jsi postup viděl.", "Drobny"))
	elif not _stav.s_postupem: v.add_child(Vzhled.napis("Příkazy tu schválně nejsou. Když si je ukážeš, u lekce zůstane poznámka.", "Drobny"))


func _hotova() -> Control:
	var v := Vzhled.sloupec(12)
	v.add_child(Vzhled.napis("Lekce %d je hotová" % _stav.ted.cislo, "Nadpis"))
	for veta: String in _stav.ted.shrnuti: v.add_child(_odrazka(veta))
	if _stav.s_postupem: v.add_child(Vzhled.napis("Závěrečný úkol jsi dodělal s ukázaným postupem. Zkus si ho někdy bez něj.", "Tlumeny"))
	var r := Vzhled.radek(10)
	if _stav.dalsi:
		var dal := _tlacitko("Lekce %d: %s" % [_stav.dalsi.cislo, _stav.dalsi.nazev], {"co": "lekce", "id": _stav.dalsi.id}, "Hlavni")
		r.add_child(dal)
	else: r.add_child(_tlacitko("Výběr témat", {"co": "temata"}, "Hlavni"))
	r.add_child(_tlacitko("Přehled lekcí", {"co": "tema", "id": _stav.tema}))
	v.add_child(r)
	return v


func _vsechny_kroky(hotovych: int) -> Control:
	var v := Vzhled.sloupec(6)
	if hotovych: v.add_child(Vzhled.bohaty(_stav.ted.pripraveno, Styl.TLUMENY, "Na začátku:"))
	for i in _stav.kroky.size():
		var k: Dictionary = _stav.kroky[i]
		var radek := Vzhled.radek_kroku(str(i + 1), k.nazev, Styl.TEXT if k.stav == "ted" else Styl.TLUMENY, "square-check" if k.stav == "hotovo" else "")
		if k.stav != "hotovo":
			v.add_child(radek)
			continue
		var obsah := Vzhled.sloupec(4)
		if k.vysledek: obsah.add_child(Vzhled.bohaty(k.vysledek, Styl.TLUMENY))
		obsah.add_child(_dokumentace(k.odkaz))
		v.add_child(Vzhled.sbalene(_otevrene, "%s-%d" % [_stav.ted.id, i], radek, obsah))
	return Vzhled.sbalene(_otevrene, "kroky", Vzhled.napis("Všechny kroky lekce (%d z %d hotových)" % [hotovych, _stav.kroky.size()], "Titulek"), v)
