extends RefCounted
## Inventář a noční reporty. Data přijdou až na otevření záložky, proto se vždycky staví celé znovu.

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")


static func inventar(data: Dictionary, zkopiruj: Callable) -> Control:
	var v := Vzhled.sloupec(14)
	v.add_child(Vzhled.napis("Soubory, které jsi napsal. Jsou opravdové, po úpravě adres je použiješ i na skutečném serveru." if data.soubory
		else "Zatím prázdný. Jakmile v editoru napíšeš první soubor, objeví se tady a půjde zkopírovat.", "Tlumeny"))
	if data.soubory.is_empty(): return v
	var r := Vzhled.radek(14)
	r.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(r)

	var nahled := Vzhled.karta()
	nahled.size_flags_stretch_ratio = 2.1
	var uvnitr := Vzhled.sloupec(10)
	nahled.add_child(uvnitr)
	var hlava := Vzhled.radek(14)
	var cesta := Vzhled.napis("", "Titulek")
	cesta.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hlava.add_child(cesta)
	var obsah := Vzhled.kod("", Color("cdd6df"), 18)
	var vybrany := [{}]
	hlava.add_child(Vzhled.tlacitko("Zkopírovat do schránky", func() -> void: zkopiruj.call(vybrany[0].obsah, vybrany[0].nazev), "Hlavni"))
	uvnitr.add_child(hlava)
	uvnitr.add_child(Vzhled.posuvnik(obsah))

	var seznam := Vzhled.sloupec(4)
	var skupina := ButtonGroup.new()
	for s: Dictionary in data.soubory:
		var popis := Vzhled.sloupec(0)
		popis.add_child(Vzhled.napis(s.nazev, "Podnadpis"))
		popis.add_child(Vzhled.napis("%s:%s%s" % [s.server, s.cesta, ", stejný i na " + ", ".join(s.dalsi) if s.dalsi else ""], "Drobny"))
		var ukaz := func() -> void:
			vybrany[0] = s
			cesta.text = "%s:%s" % [s.server, s.cesta]
			obsah.clear()
			obsah.add_text(s.obsah)
		var b := Vzhled.velke_tlacitko(popis, ukaz, "Radek", Vector2(12, 8))
		b.toggle_mode = true
		b.button_group = skupina
		b.accessibility_name = s.nazev
		seznam.add_child(b)
		if s == data.soubory[0]:
			b.button_pressed = true
			ukaz.call()
	r.add_child(Vzhled.posuvnik(seznam))
	r.add_child(nahled)
	return v


static func reporty(data: Dictionary) -> Control:
	var v := Vzhled.sloupec(14)
	v.add_child(Vzhled.napis("Co se dělo, zatímco jsi spal. Cíl je nula ručních zásahů." if data.noci else "Ještě jsi nespal. Tlačítko „Jdu spát“ se odemkne po první misi.", "Tlumeny"))
	if data.vrchol:
		var k := Vzhled.karta("Hotovo")
		k.add_child(Vzhled.bohaty("Udělal jsem sám sebe zbytečným", Styl.TEXT, "Achievement:", 21))
		v.add_child(k)
	var r := Vzhled.radek(14)
	r.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(r)

	if data.noci:
		var noci := Vzhled.sloupec(12)
		for i in data.noci.size(): noci.add_child(_noc(data.noci[i], i == 0))
		var vlevo := Vzhled.posuvnik(noci)
		vlevo.size_flags_stretch_ratio = 1.7
		r.add_child(vlevo)
	if data.mise:
		var mise := Vzhled.sloupec(12)
		for m: Dictionary in data.mise:
			var k := Vzhled.karta()
			var uvnitr := Vzhled.sloupec(10)
			var hlava := Vzhled.radek()
			var nazev := Vzhled.napis(m.nazev, "Podnadpis")
			nazev.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			hlava.add_child(nazev)
			hlava.add_child(Vzhled.hvezdy(m.hvezdy))
			uvnitr.add_child(hlava)
			uvnitr.add_child(Vzhled.seznam_hvezd(m.hvezdy))
			k.add_child(uvnitr)
			mise.add_child(k)
		r.add_child(Vzhled.posuvnik(mise))
	return v


static func _noc(n: Dictionary, otevrena: bool) -> Control:
	var k := Vzhled.karta()
	var v := Vzhled.sloupec(10)
	k.add_child(v)
	var telo := Vzhled.sloupec(8)
	telo.visible = otevrena
	var hlava := Vzhled.radek()
	var nazev := Vzhled.napis("Noc po dni %d" % n.day, "Podnadpis")
	nazev.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hlava.add_child(nazev)
	var vysledek := Vzhled.napis("ruční zásahy: %d" % n.manual if n.manual else "bez zásahu", "", false)
	vysledek.add_theme_color_override("font_color", Vzhled.CHYBA if n.manual else Styl.MATA)
	hlava.add_child(vysledek)
	v.add_child(Vzhled.velke_tlacitko(hlava, func() -> void: telo.visible = not telo.visible, "Radek", Vector2(8, 5)))
	v.add_child(telo)

	for u: Dictionary in n.events:
		var r := Vzhled.radek(14)
		var cas := Vzhled.napis(u.time, "Titulek", false)
		cas.custom_minimum_size.x = 60
		cas.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
		cas.add_theme_color_override("font_color", Styl.MATA if u.ok else Vzhled.CHYBA)
		r.add_child(cas)
		var text := Vzhled.sloupec(0)
		text.add_child(Vzhled.napis(u.title, "Podnadpis"))
		text.add_child(Vzhled.napis(u.text + (" Díky: %s." % u.by if u.ok and u.get("by") else ""), "Tlumeny"))
		r.add_child(text)
		telo.add_child(r)

	var dostupnost := ("%.3f" % n.availability).rstrip("0").rstrip(".") if n.availability > 99.0 else ("%.1f" % n.availability).trim_suffix(".0")
	for jeden: Array in [["Zpracované požadavky", Vzhled.cislo(n.requests)], ["Výpadky", Vzhled.cislo(n.outages)], ["Vyřešilo se samo", Vzhled.cislo(n.auto)],
			["Ztracená data", Vzhled.cislo(n.lost) + " MB" if n.lost else "0"], ["Dostupnost", dostupnost.replace(".", ",") + " %"],
			["Nutné ruční zásahy", Vzhled.cislo(n.manual)], ["Ztráta" if n.profit < 0 else "Zisk", "$" + Vzhled.cislo(absf(n.profit))]]:
		var r := Vzhled.radek()
		var nazev_cisla := Vzhled.napis(jeden[0], "Tlumeny")
		nazev_cisla.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		r.add_child(nazev_cisla)
		var hodnota := Vzhled.napis(jeden[1], "", false)
		hodnota.add_theme_font_override("font", Styl.tucne())
		r.add_child(hodnota)
		telo.add_child(r)
	return k
