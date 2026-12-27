extends RefCounted
## Obsah panelů spodní lišty ve tvaru, který bere Hud.panel(). Jen čte stav hry, nic nemění.
## Panel: titul, popis, polozky a prazdno (věta místo položek, když není co ukázat).
## Položka: id, nadpis, podnadpis, text, ikona a stav, tedy krátký údaj vpravo.

const Obsah := preload("res://hra/obsah.gd")
const KANALY := {2: "telefon", 3: "posta"}
const TITULY := {2: "Telefon", 3: "Pošta", 4: "Úkoly", 5: "Síť", 6: "Batoh", 7: "Peněženka", 8: "Lidé"}
const DNY: Array[String] = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"]
const VECI: Array[Array] = [
	["pizza", "Karlova pizza", "Dvojitej sýr. Najdeš ji v lednici."],
	["zasoby", "Jídlo v lednici", "Na rychlou svačinu, nebo na pořádný vaření."],
	["kafe", "Kafe", "Postaví tě na nohy. Večer ti je zase podrazí."],
]


static func panel(h: RefCounted, cislo: int) -> Dictionary:
	var polozky: Array[Dictionary] = []
	var popis := ""
	var prazdno := ""
	match cislo:
		2, 3:
			polozky = _zpravy(h, KANALY[cislo])
			var novych: int = h.neprectene(cislo)
			popis = "Nepřečtené: %d" % novych if novych else ""
			prazdno = "Nikdo nepíše. Užij si to, dokud to trvá." if cislo == 2 else "Schránka je prázdná."
		4:
			for u in ukoly(h): polozky.append(_radek_ukolu(u))
		5:
			# Servery zná jen terminálová hra, položky dodá most.
			prazdno = "Zatím žádný servery. První rozjedeš v terminálu na počítači."
		6:
			for v in VECI:
				if h.get(v[0]) > 0: polozky.append({"id": v[0], "nadpis": v[1], "podnadpis": "", "text": v[2], "ikona": "utensils", "stav": "%d×" % h.get(v[0])})
			prazdno = "Nic k jídlu, nic k pití. Batoh je v tomhle upřímnej."
		7:
			polozky = _pohyby(h)
			popis = "Zůstatek %s" % koruny(h.penize)
			prazdno = "Žádný pohyby. Peníze zatím jen leží, a ani to jim dlouho nevydrží."
		8: polozky = [_karel(h)]
	return {"titul": TITULY.get(cislo, ""), "popis": popis, "polozky": polozky, "prazdno": prazdno if polozky.is_empty() else ""}


static func _kdy(h: RefCounted, cas: float) -> String:
	return "%s %s" % [DNY[int(cas / 1440.0) % 7], h.hodiny(cas)]


## Nejnovější nahoře, nepřečtené zvýrazněné.
static func _zpravy(h: RefCounted, kanal: String) -> Array[Dictionary]:
	var ven: Array[Dictionary] = []
	for i: int in h.zpravy.size():
		var z: Dictionary = h.zpravy[i]
		if z.kanal != kanal: continue
		ven.push_front({"id": i, "nadpis": z.predmet if z.predmet else z.od, "podnadpis": "%s, %s" % [z.od, _kdy(h, z.cas)] if z.predmet else _kdy(h, z.cas),
			"text": z.text, "ikona": "mail" if kanal == "posta" else "smartphone", "stav": "" if z.precteno else "nove"})
	return ven


## Úkoly od nejdůležitějšího: rozdělaná práce, Karel, server, a nakonec to, co už je uzavřené.
## Úkol: id, nazev, kroky [{text, hotovo}], odmena, termin a stav (aktivni, hotovo, spatne).
static func ukoly(h: RefCounted) -> Array[Dictionary]:
	var ven: Array[Dictionary] = []
	if not h.zakazka.is_empty():
		var z: Dictionary = Obsah.ZAKAZKY[h.zakazka.id]
		var kroky: Array[Dictionary] = []
		for i: int in z.kroky.size(): kroky.append({"text": z.kroky[i], "hotovo": i < h.zakazka.hotovo})
		ven.append(_ukol(h.zakazka.id, z.nazev, kroky, koruny(h.zakazka.odmena) if h.zakazka.odmena > 0 else "pizza a dobrý slovo", _kdy(h, h.zakazka.termin)))
	if h.volba == "" or not h.navsteva.is_empty():
		var kroky: Array[Dictionary] = [{"text": "Promluv s Karlem" if h.kde_je_karel() != &"pryc" else "Počkej, až se Karel zase staví", "hotovo": false}]
		ven.append(_ukol("dvere", "První zakázka" if h.volba == "" else "Karel u dveří", kroky, "???"))
	var server: Array[Dictionary] = [{"text": "Dostaň hru na server (počítač, terminál)", "hotovo": not h.mise.is_empty()}]
	ven.append(_ukol("krypta", "Rozjet Kryptu", server, "kluci přestanou psát", "", "aktivni" if h.mise.is_empty() else "hotovo"))
	for i: int in range(h.hotove.size() - 1, -1, -1):
		var x: Dictionary = h.hotove[i]
		var kroky: Array[Dictionary] = [{"text": x.text, "hotovo": x.povedlo_se}]
		ven.append(_ukol("%s_%d" % [x.id, i], Obsah.ZAKAZKY[x.id].nazev, kroky, "", _kdy(h, x.cas), "hotovo" if x.povedlo_se else "spatne"))
	return ven


static func _ukol(id: String, nazev: String, kroky: Array[Dictionary], odmena: String, termin := "", stav := "aktivni") -> Dictionary:
	return {"id": id, "nazev": nazev, "kroky": kroky, "odmena": odmena, "termin": termin, "stav": stav}


static func _radek_ukolu(u: Dictionary) -> Dictionary:
	var hotovych: int = u.kroky.filter(func(k: Dictionary) -> bool: return k.hotovo).size()
	var text: PackedStringArray = []
	for i: int in u.kroky.size(): text.append("%d. %s%s" % [i + 1, u.kroky[i].text, " (hotovo)" if u.kroky[i].hotovo else ""])
	if u.odmena: text.append("\nOdměna: %s" % u.odmena)
	if u.termin: text.append(("Termín: %s" if u.stav == "aktivni" else "Uzavřeno: %s") % u.termin)
	return {"id": u.id, "nadpis": u.nazev, "podnadpis": "%d z %d" % [hotovych, u.kroky.size()] if u.stav == "aktivni" else "", "text": "\n".join(text),
		"ikona": "square-check" if u.stav == "hotovo" else "square", "stav": u.stav}


static func _pohyby(h: RefCounted) -> Array[Dictionary]:
	var ven: Array[Dictionary] = []
	for i: int in h.pohyby.size():
		var p: Dictionary = h.pohyby[i]
		var castka := ("+" if p.castka > 0 else "") + koruny(p.castka)
		ven.push_front({"id": i, "nadpis": p.popis, "podnadpis": _kdy(h, p.cas), "text": castka, "ikona": "wallet", "stav": castka})
	return ven


static func _karel(h: RefCounted) -> Dictionary:
	var kdo := "skoro rodina" if h.vztah >= 80 else "kámoš" if h.vztah >= 50 else "známej" if h.vztah >= 30 else "radši přechází na druhej chodník"
	var historie := "\n".join(h.karel.map(func(z: Dictionary) -> String: return "%s  %s" % [_kdy(h, z.cas), z.text]))
	return {"id": "karel", "nadpis": "Karel", "podnadpis": "Holičství za rohem, %s" % kdo, "ikona": "karel", "stav": "%d %%" % h.vztah,
		"text": historie if historie else "Znáte se od základky. Zatím ti nic nedluží a ty jemu taky ne."}


static func koruny(castka: int) -> String:
	var c := str(absi(castka))
	return ("−" if castka < 0 else "") + (c.left(-3) + " " + c.right(3) if c.length() > 3 else c) + " Kč"
