extends SceneTree
## Zkouška pravidel bez obrazovky: godot --headless --path <projekt> -s res://hra/zkouska_hra.gd
## Chyba ve skriptu Godot jen vypíše a jede dál, proto ji počítá Hlidac a zkouška kvůli ní neprojde.

const H := preload("res://hra/hra.gd")
const Obsah := preload("res://hra/obsah.gd")

class Hlidac extends Logger:
	var chyby: PackedStringArray = []
	func _log_error(funkce: String, soubor: String, radek: int, kod: String, duvod: String, _e: bool, _t: int, _b: Array[ScriptBacktrace]) -> void:
		chyby.append("%s:%d %s %s %s" % [soubor, radek, funkce, kod, duvod])

var hlidac := Hlidac.new()
var chyby := 0
var overeno := 0
var noci: Dictionary


func _initialize() -> void:
	OS.add_logger(hlidac)
	noci = JSON.parse_string(FileAccess.get_file_as_string("res://hra/zkouska_noci.json"))
	for zkouska: Callable in [_obsah_drzi_pohromade, _zacatek, _prvni_hodina, _zanedbani, _nabidka_akci, _jidlo_a_kafe, _pozvolny_cas,
			_za_penize_vcas, _za_penize_pozde, _za_pizzu, _odmitnuti, _ignorovany_karel, _klepani_a_prace,
			_noc_bez_reportu, _noc_s_vypadkem, _noc_bez_vypadku, _noc_s_rozbitou_zaplatou, _kdy_vzbudi_vypadek, _vypadek_nikdy_nepomuze, _noc_po_pulnoci, _noc_podruhe, _vycerpani, _usnuti_u_prace,
			_terminal, _ulozeni, _poskozeny_stav, _bez_jidla_a_penez, _nahodne_hrani, _panely, _delka_hrani]:
		var pred := chyby
		zkouska.call()
		print("HRA %s %s" % ["OK   " if chyby == pred else "CHYBA", zkouska.get_method().trim_prefix("_").replace("_", " ")])
	for c in hlidac.chyby: _over("chyba skriptu: " + c, false)
	print("HRA ověřeno %d, chyb %d" % [overeno, chyby])
	quit(1 if chyby else 0)


func _over(co: String, ok: bool) -> void:
	overeno += 1
	if ok: return
	chyby += 1
	print("    nesedí: ", co)


# ---------------------------------------------------------------- pomůcky

func _nova(vztah_s_karlem := "") -> H:
	var h := H.new()
	if vztah_s_karlem: _odpovez(h, vztah_s_karlem)
	return h


## Projde rozhovor až do konce a vybere zadanou odpověď.
func _odpovez(h: H, odpoved: String) -> void:
	var k := h.rozhovor()
	for i in 20:
		if k.is_empty() or k.konec: return
		k = h.rozhovor(odpoved if k.volby else &"")
	_over("rozhovor skončí (%s)" % odpoved, false)


func _den(h: H, cislo_dne: int, hodina: float) -> void:
	var kam := (cislo_dne - 1) * 1440.0 + hodina * 60.0
	while h.cas < kam - 0.001 and not h.usina: h.tik(minf(kam - h.cas, 5.0))
	_over("dojde na den %d %s h bez usnutí" % [cislo_dne, hodina], not h.usina)


## Večer se navečeří a jde spát před jedenáctou, ráno se nasnídá.
func _slusna_noc(h: H, zprava := {}) -> Dictionary:
	h.akce(&"pizza" if h.pizza else &"jidlo")
	if h.sviti: h.akce(&"lampy")
	var v := h.spat(zprava)
	h.akce(&"pizza" if h.pizza else &"varit")
	return v


func _pracuj(h: H, kolikrat: int) -> void:
	for i in kolikrat:
		if h.hlad < 30.0: h.akce(&"pizza" if h.pizza else &"jidlo" if h.zasoby else &"zbytky")
		var v := h.akce(&"prace")
		_over("sezení %d jde: %s" % [i + 1, v.duvod], v.ok and not v.usnul)


func _psal(h: H, od: String, kus: String) -> bool:
	return h.zpravy.any(func(z: Dictionary) -> bool: return z.od == od and kus in z.text)


func _v_mezich(h: H) -> bool:
	for p in H.POTREBY:
		if h.get(p) < 0.0 or h.get(p) > 100.0: return false
	return h.penize >= 0 and h.zasoby >= 0 and h.pizza >= 0 and h.kafe >= 0 and absi(h.reputace) <= 100 and h.vztah >= 0 and h.vztah <= 100 and is_finite(h.cas)


## Posluchač, který drží hru, by jinak zůstal v paměti s ní.
func _odpoj(h: H) -> void:
	for s in h.udalost.get_connections(): h.udalost.disconnect(s.callable)


func _stejne(a: H, b: H) -> bool:
	return JSON.stringify(a.uloz(), "", true, true) == JSON.stringify(b.uloz(), "", true, true)


func _pres_json(h: H) -> H:
	return H.nacti(JSON.parse_string(JSON.stringify(h.uloz(), "", true, true)))


# ---------------------------------------------------------------- obsah

## Překlep v odkazu mezi daty by se jinak projevil až po hodině hraní.
func _obsah_drzi_pohromade() -> void:
	var pouzite := {}
	var pohyby := ["stoji", "jde", "sedi", "pise", "lezi", "mluvi", "telefon", "sedni", "vstan", "lehni", "vstan_z_postele", "bere", "ji", "mava"]
	for id: String in Obsah.AKCE:
		_over("%s: místo a pohyb jsou ve smlouvě" % id, Obsah.AKCE[id].misto in H.MISTA and Obsah.AKCE[id].pohyb in pohyby)
	for id: String in Obsah.ROZHOVORY:
		var r: Dictionary = Obsah.ROZHOVORY[id]
		pouzite[r.nechal] = true
		var dostupne := {r.start: true}
		for uzel: Dictionary in r.uzly.values():
			_over("%s: uzel má co říct" % id, uzel.vety.size() > 0)
			for v: Dictionary in uzel.get("volby", []): dostupne[v.uzel] = true
			if uzel.has("nasledek"): pouzite[uzel.nasledek] = true
		_over("%s: uzly na sebe navazují" % id, r.uzly.has_all(dostupne.keys()) and dostupne.size() == r.uzly.size())
	for id: String in Obsah.NASLEDKY:
		var n: Dictionary = Obsah.NASLEDKY[id]
		for p: Dictionary in n.get("plan", []): pouzite[p.co] = true
		if n.has("odklad"): pouzite[n.odklad] = true
		if n.has("navsteva"): _over("%s: návštěva má rozhovor" % id, Obsah.ROZHOVORY.has(n.navsteva.rozhovor))
		if n.has("zakazka"):
			_over("%s: zakázka existuje" % id, Obsah.ZAKAZKY.has(n.zakazka.id))
			pouzite[n.zakazka.hotovo] = true
			pouzite[n.zakazka.po_terminu] = true
	pouzite["donaska"] = true
	_over("každý následek existuje a k něčemu je", pouzite.size() == Obsah.NASLEDKY.size() and Obsah.NASLEDKY.has_all(pouzite.keys()))


# ---------------------------------------------------------------- čas a potřeby

func _zacatek() -> void:
	var s := H.new().stav()
	_over("začátek podle zadání", s == {"energie": 83.0, "hlad": 46.0, "nalada": 92.0, "stres": 12.0, "penize": 4850, "reputace": 0, "uroven": 1, "den": "Pondělí", "cislo_dne": 1, "hodiny": "19:42"})
	_over("Karel stojí ve dveřích s pizzou", H.new().kde_je_karel() == &"dvere" and H.new().ma_karel_pizzu())


func _prvni_hodina() -> void:
	var h := H.new()
	var pred := h.stav()
	var ohlasy := []
	h.udalost.connect(func(u: Dictionary) -> void: ohlasy.append(u))
	h.tik(60.0)
	for p in H.POTREBY: _over("%s se za hodinu nečinnosti nezhorší o víc než 6" % p, absf(h.get(p) - pred[p]) <= 6.0)
	_over("hlad klesl a energie taky", h.hlad < pred.hlad and h.energie < pred.energie)
	_over("nic zlého se nestalo", ohlasy.is_empty() and h.reputace == 0 and h.penize == 4850)
	_over("je 20:42", h.hodiny() == "20:42")


func _zanedbani() -> void:
	var dobre := _nova("odmitnout")
	_den(dobre, 1, 22.5)
	_slusna_noc(dobre)
	var spatne := _nova("odmitnout")
	_den(spatne, 1, 23.9)
	spatne.akce(&"kafe")
	spatne.akce(&"kafe")
	_den(spatne, 2, 4.0)
	spatne.spat()
	_over("zanedbaný hráč se probudí s menší energií (%.0f proti %.0f)" % [spatne.energie, dobre.energie], spatne.energie < dobre.energie - 15.0)
	_over("a hladový", spatne.hlad < 15.0 and dobre.hlad > 60.0)
	_den(dobre, 2, 14.0)
	_den(spatne, 2, 14.0)
	_over("a odpoledne je na tom pořád hůř", spatne.energie < dobre.energie - 15.0 and spatne.nalada < dobre.nalada - 15.0)


func _nabidka_akci() -> void:
	for h: H in [H.new(), _nova("penize"), _nova("odmitnout")]:
		for rano: bool in [false, true]:
			if rano and h.kde_je_karel() == &"pryc": h.spat()
			for misto in H.MISTA:
				for a in h.mozne_akce(misto):
					var kopie := H.nacti(h.uloz())
					var v := kopie.akce(a.id)
					_over("%s: nabídka sedí s výsledkem" % a.id, v.ok == a.jde and v.duvod == a.duvod and (a.jde or a.duvod != ""))
					_over("%s: má název" % a.id, a.nazev != "")
					if not a.jde: _over("%s: odmítnutí nic nezmění" % a.id, _stejne(kopie, h))
					else: _over("%s: vrací vše pro scénu" % a.id, v.has_all(["pohyb", "misto", "minut", "zmeny", "text", "otevri", "usnul"]) and v.pohyb != &"" and is_equal_approx(kopie.cas, h.cas + a.minut))
	var h := H.new()
	_over("neznámá činnost neprojde", not h.akce(&"letet").ok and not h.akce(&"prace").ok and h.mozne_akce(&"sklep").is_empty())
	_over("v noci se nabízí spánek, ve dne zdřímnutí", h.mozne_akce(&"postel")[0].id == &"spat")
	h.rozhovor()
	_over("uprostřed rozhovoru se neodchází", not h.akce(&"jidlo").ok and not h.spat().ok)


func _jidlo_a_kafe() -> void:
	var h := _nova("odmitnout")
	var v := h.akce(&"varit")
	_over("vaření zasytí, vezme zásobu a změny jsou skutečné", v.zmeny.hlad > 35 and h.zasoby == 1 and roundi(46.0 + v.zmeny.hlad) == roundi(h.hlad))
	v = h.akce(&"nakup")
	_over("nákup stojí peníze hned", h.penize == 4850 - 390 and v.zmeny.penize == -390 and h.zasoby == 1)
	_over("druhý kurýr nepojede", not h.akce(&"nakup").ok)
	h.tik(46.0)
	_over("jídlo dorazí za 45 minut", h.zasoby == 5 and h.kafe == 7)
	h.energie = 30.0
	var zisky := []
	for i in 3: zisky.append(h.akce(&"kafe").zmeny.energie)
	_over("každé další kafe pomůže míň %s" % [zisky], zisky[0] > zisky[1] and zisky[1] > zisky[2])
	var bez: H = _nova("odmitnout")
	var s_kafem: H = _nova("odmitnout")
	for x: H in [bez, s_kafem]: _den(x, 1, 22.0)
	s_kafem.akce(&"kafe")
	for x: H in [bez, s_kafem]: x.energie = 40.0
	bez.spat()
	s_kafem.spat()
	_over("večerní kafe zhorší spánek (%.0f proti %.0f)" % [s_kafem.energie, bez.energie], s_kafem.energie < bez.energie - 10.0)
	_over("okno pomůže, ale ne pořád dokola", bez.akce(&"okno").ok and not bez.akce(&"okno").ok)
	bez.akce(&"lampy")
	_over("lampička přepíná", not bez.sviti and bez.mozne_akce(&"lampicka")[0].nazev == "Rozsvítit")


func _pozvolny_cas() -> void:
	var po_snimcich := _nova("penize")
	var najednou := _nova("penize")
	for i in 60 * 60 * 5: po_snimcich.tik(1.0 / 60.0)
	najednou.tik(300.0)
	for p in H.POTREBY: _over("%s nezávisí na délce snímku" % p, absf(po_snimcich.get(p) - najednou.get(p)) < 0.2)
	var cas := najednou.cas
	for spatne: float in [0.0, -5.0, NAN, INF]: najednou.tik(spatne)
	_over("nesmyslný krok času nic neudělá", najednou.cas == cas)


# ---------------------------------------------------------------- Karel

func _za_penize_vcas() -> void:
	var h := _nova()
	h.rozhovor()
	var k := h.rozhovor()
	_over("Karel říká obě věty ze zadání a dá tři volby", "sešit mi včera někdo polil" in k.text and k.volby.size() == 3)
	_over("bez odpovědi se dál nejde", h.rozhovor() == k and h.rozhovor(&"nesmysl") == k)
	h.tik(30.0)
	_over("při rozhovoru čas stojí", h.hodiny() == "19:42")
	var stres := h.stres
	h.rozhovor(&"penize")
	_over("hned: záloha, stres a termín", h.penize == 4850 + 1500 and h.stres > stres and h.zakazka.termin == 1440.0 + 19 * 60)
	for i in 5: h.rozhovor()
	_over("Karel odešel a nechal pizzu", h.kde_je_karel() == &"pryc" and h.pizza == 3 and h.akce(&"pizza").ok)
	_pracuj(h, 1)
	_over("objednávka přijde poštou", _psal(h, "Karel", "Termín zítra v 19:00"))
	_slusna_noc(h)
	_over("ráno zbývají tři sezení", h.zakazka.hotovo == 1)
	_den(h, 2, 9.5)
	_over("Karel se ráno připomene", _psal(h, "Karel", "Netlačím"))
	var reputace := h.reputace
	_pracuj(h, 3)
	_over("další den po dodání: doplatek a reputace", h.den() == 2 and h.penize == 4850 + 3000 and h.reputace > reputace and _psal(h, "Karel", "JEDE TO"))
	_over("zakázka je uzavřená a po termínu nikdo nepřijde", h.zakazka.is_empty() and h.hotove.size() == 1)
	_den(h, 2, 20.0)
	_over("po dodání Karel neklepe", h.kde_je_karel() == &"pryc")


func _za_penize_pozde() -> void:
	var h := _nova("penize")
	_slusna_noc(h)
	_den(h, 2, 18.9)
	_over("do sedmi je klid", h.kde_je_karel() == &"pryc")
	_den(h, 2, 19.1)
	_over("po termínu Karel klepe", h.kde_je_karel() == &"klepe" and h.rozhovor().is_empty() and h.mozne_akce(&"dvere")[0].jde)

	var odklad := H.nacti(h.uloz())
	_over("otevřít vede na rozhovor", odklad.akce(&"otevrit").otevri == &"rozhovor")
	_odpovez(odklad, "odklad")
	_over("odklad: termín o den dál, doplatek o 500 nižší, reputace dolů", odklad.zakazka.termin == 2 * 1440.0 + 19 * 60 and odklad.zakazka.odmena == 1000 and odklad.reputace < 0)
	var podruhe := H.nacti(odklad.uloz())
	_slusna_noc(odklad)
	_pracuj(odklad, 4)
	_over("dodáno druhý den: menší doplatek", odklad.penize == 4850 + 1500 + 1000)
	_slusna_noc(podruhe)
	_den(podruhe, 3, 19.1)
	_over("ani podruhé: konec zakázky a reputace hodně dolů", podruhe.zakazka.is_empty() and podruhe.reputace <= -4 and _psal(podruhe, "Karel", "Dal jsem to synovci") and not podruhe.hotove[0].povedlo_se)

	var vratit := H.nacti(h.uloz())
	vratit.akce(&"otevrit")
	_odpovez(vratit, "vratit")
	_over("vrácení: záloha pryč, zakázka zrušená", vratit.penize == 4850 and vratit.zakazka.is_empty())
	var chudy := H.nacti(h.uloz())
	chudy.penize = 100
	chudy.akce(&"otevrit")
	_odpovez(chudy, "vratit")
	_over("kdo zálohu utratil, neskončí v mínusu", chudy.penize == 0)

	_den(h, 2, 20.2)
	_over("neotevřít: Karel napíše, strhne si a termín běží dál", h.kde_je_karel() == &"pryc" and _psal(h, "Karel", "Klepal jsem") and h.zakazka.odmena == 1000 and h.reputace < 0)


func _za_pizzu() -> void:
	var h := _nova("pizza")
	_over("hned: žádné peníze, ale nálada a vztah", h.penize == 4850 and h.nalada > 92.0 and h.vztah > 55)
	h.tik(26.0)
	_over("cestou domů poděkuje", _psal(h, "Karel", "dík") and h.neprectene(2) == 1)
	_slusna_noc(h)
	var reputace := h.reputace
	_den(h, 2, 11.1)
	_over("další den tě Karel doporučí", h.reputace > reputace and _psal(h, "Karel", "Říkal jsem o tobě v krámě"))
	_pracuj(h, 4)
	_over("dodání za pizzu nic neplatí, zvedne reputaci", h.penize == 4850 and h.reputace > reputace + 2 and h.zakazka.is_empty())
	_den(h, 2, 19.5)
	_slusna_noc(h)
	_den(h, 3, 9.1)
	_over("doporučení přinese placenou práci", h.zakazka.id == "kvetiny" and h.neprectene(3) > 0)
	_pracuj(h, 1)
	_over("a peníze", h.penize == 4850 + 900)

	var lenoch := _nova("pizza")
	for i in 3:
		_slusna_noc(lenoch)
		_den(lenoch, i + 2, 19.1)
	_over("slib za pizzu má taky termín", lenoch.zakazka.is_empty() and _psal(lenoch, "Karel", "Laminovanej"))


func _odmitnuti() -> void:
	var h := _nova("odmitnout")
	_over("hned: klid a pizza", h.stres < 12.0 and h.zakazka.is_empty() and h.pizza == 3)
	_slusna_noc(h)
	_den(h, 2, 10.0)
	_over("další den: synovec, zpráva a reputace dolů", _psal(h, "Karel", "Synovec to dodělal") and h.reputace < 0)
	_den(h, 2, 17.1)
	_over("Karel se vrátí a klepe", h.kde_je_karel() == &"klepe" and not h.ma_karel_pizzu())
	var spravit := H.nacti(h.uloz())
	spravit.akce(&"otevrit")
	_odpovez(spravit, "spravit")
	_pracuj(spravit, 2)
	_over("oprava po synovci: 2 000 Kč a reputace", spravit.penize == 4850 + 2000 and spravit.reputace > h.reputace)
	var nechat := H.nacti(h.uloz())
	nechat.akce(&"otevrit")
	_odpovez(nechat, "nechat")
	_over("nechat ho v tom: vztah dolů, žádná práce", nechat.vztah < h.vztah and nechat.zakazka.is_empty() and _psal(nechat, "Karel", "vracím se k sešitu"))
	var vztah := h.vztah
	_den(h, 2, 18.7)
	_over("neotevřít je totéž", h.kde_je_karel() == &"pryc" and h.vztah < vztah)


func _ignorovany_karel() -> void:
	var h := H.new()
	_den(h, 1, 21.6)
	_over("Karel nečeká věčně, pizzu nechá", h.kde_je_karel() == &"pryc" and h.pizza == 3 and h.volba == "" and _psal(h, "Karel", "stavím se zejtra"))
	_slusna_noc(h)
	_den(h, 2, 10.1)
	_over("ráno přijde znovu", h.kde_je_karel() == &"klepe" and h.ma_karel_pizzu())
	var podruhe := H.nacti(h.uloz())
	podruhe.akce(&"otevrit")
	_odpovez(podruhe, "penize")
	_over("a nabídka pořád platí, termín je zase zítra", podruhe.penize == 6350 and podruhe.zakazka.termin == 2 * 1440.0 + 19 * 60)
	_den(h, 2, 12.0)
	_over("podruhé to vezme jako ne", h.volba == "odmitnout")
	_slusna_noc_od(h, 22.0)
	_den(h, 3, 9.6)
	_over("a synovec se ozve", _psal(h, "Karel", "Synovec to dodělal"))
	var spani := H.new()
	spani.spat()
	_over("jít spát před jeho očima ho taky vyřídí", spani.volba == "" and spani.pizza == 3 and spani.kde_je_karel() == &"pryc")


func _slusna_noc_od(h: H, hodina: float) -> void:
	_den(h, h.den(), hodina)
	_slusna_noc(h)


func _klepani_a_prace() -> void:
	var h := _nova("penize")
	_slusna_noc(h)
	_pracuj(h, 3)
	if h.hlad < 60.0: h.akce(&"varit")
	_den(h, 2, 18.5)
	h.akce(&"prace")
	_over("kdo dodělává, když Karel klepe, ten dodal", h.zakazka.is_empty() and h.kde_je_karel() == &"pryc" and h.penize == 4850 + 3000)
	var o := _nova("odmitnout")
	_slusna_noc(o)
	_den(o, 2, 16.9)
	o.akce(&"odpocinek")
	o.tik(20.0)
	_over("dlouhá činnost Karla nevyžene", o.kde_je_karel() == &"klepe")


# ---------------------------------------------------------------- noc

func _jmena(v: Dictionary) -> Array:
	return v.kroky.map(func(k: Dictionary) -> String: return String(k.krok))


func _noc_bez_reportu() -> void:
	var h := _nova("odmitnout")
	_den(h, 1, 23.0)
	var pred := h.energie
	var v := h.spat()
	_over("bez terminálové hry se spí normálně", v.ok and not v.vzbuzen and _jmena(v) == ["usnout", "rano"])
	_over("energie se doplní", h.energie > pred and h.energie > 90.0)
	_over("ráno je úterý sedm a stres je pryč", h.den() == 2 and h.hodiny() == "7:00" and h.stres < 5.0)
	_over("kroky navazují", v.kroky[0].minut == 480 and v.kroky[0].cas == "23:00" and v.kroky[1].cas == "7:00")
	_over("podruhé hned spát nejde", not h.spat().ok)
	var unaveny := _nova("odmitnout")
	_den(unaveny, 1, 23.0)
	unaveny.energie = 20.0
	unaveny.stres = 10.0
	var na_podlaze := H.nacti(unaveny.uloz())
	na_podlaze.usina = true
	unaveny.spat()
	na_podlaze.spat()
	_over("klidná noc v posteli postaví na nohy i vyčerpaného (%.0f)" % unaveny.energie, unaveny.energie > 90.0)
	_over("mimo postel se spí hůř (%.0f)" % na_podlaze.energie, na_podlaze.energie < unaveny.energie - 5.0)


func _noc_s_vypadkem() -> void:
	for jaka: String in ["po_prvni_misi", "v_treti_misi"]:
		var h := _nova("penize")
		_den(h, 1, 22.5)
		var klid := H.nacti(h.uloz())
		klid.spat(noci.po_druhe_misi)
		var penize := h.penize
		var v := h.spat(noci[jaka])
		_over("%s: vzbudí a zase uspí" % jaka, v.ok and v.vzbuzen and _jmena(v) == ["usnout", "vzbudit", "zasah", "znovu_usnout", "rano"])
		var budik := int(v.kroky[1].cas.get_slice(":", 0)) * 60 + int(v.kroky[1].cas.get_slice(":", 1))
		_over("%s: vzbudí kolem třetí (%s)" % [jaka, v.kroky[1].cas], budik >= 150 and budik < 210)
		var pred: Dictionary = v.kroky[2].stav
		var po: Dictionary = v.kroky[3].stav
		_over("%s: zásah stojí energii, náladu a stres" % jaka, po.energie < pred.energie - 8.0 and po.nalada < pred.nalada - 8.0 and po.stres > pred.stres + 10.0)
		for i: int in [0, 3]: _over("%s: samotný spánek energii nikdy nebere" % jaka, v.kroky[i + 1].stav.energie >= v.kroky[i].stav.energie)
		_over("%s: ráno je unavenější (%.0f proti %.0f)" % [jaka, h.energie, klid.energie], h.energie < klid.energie - 25.0 and h.nalada < klid.nalada and h.stres > klid.stres)
		_over("%s: peníze firmy nejsou moje peníze" % jaka, h.penize == penize)
		_over("%s: ráno je v poště hlášení" % jaka, h.zpravy[-1].predmet == "Noc s výpadkem" and "Večerní špička" in h.zpravy[-1].text)
		_pracuj(h, 2)
		_pracuj(klid, 2)
		_over("%s: práce druhý den trvá déle nebo skončí v horším" % jaka, h.cas > klid.cas or h.energie < klid.energie - 25.0)


func _noc_bez_vypadku() -> void:
	for jaka: String in ["po_druhe_misi", "jen_zaplata", "po_bossu"]:
		var h := _nova("odmitnout")
		_den(h, 1, 22.5)
		var pred := h.energie
		var v := h.spat(noci[jaka])
		_over("%s: nikdo nevstává" % jaka, v.ok and not v.vzbuzen and _jmena(v) == ["usnout", "rano"])
		_over("%s: energie se doplní" % jaka, h.energie > pred and h.energie > 90.0)
		_over("%s: hlášení o klidné noci" % jaka, h.zpravy[-1].predmet == "Klidná noc" and ("záplata" in h.zpravy[-1].text) == (jaka == "jen_zaplata"))


## Noční playbook, který hru shodí všude, je výpadek jako každý jiný. Budí, i když jde o záplatu.
func _noc_s_rozbitou_zaplatou() -> void:
	var h := _nova("odmitnout")
	_den(h, 1, 22.5)
	var klid := H.nacti(h.uloz())
	klid.spat(noci.po_bossu)
	var v := h.spat(noci.rozbita_zaplata)
	var spadla: Dictionary = noci.rozbita_zaplata.events.filter(func(u: Dictionary) -> bool: return not u.ok)[0]
	_over("rozbitá záplata: vzbudí ve chvíli, kdy hru shodila (%s)" % spadla.time, v.vzbuzen and v.kroky[1].cas.lpad(5, "0") == spadla.time)
	_over("rozbitá záplata: ráno je unavenější (%.0f proti %.0f)" % [h.energie, klid.energie], h.energie < klid.energie - 25.0)
	_over("rozbitá záplata: hlášení o výpadku", h.zpravy[-1].predmet == "Noc s výpadkem" and "nejede" in h.zpravy[-1].text)


## Kdy postava vstane k výpadku: hned, jen k večernímu až kolem třetí, a nikdy dřív, než nastal.
func _kdy_vzbudi_vypadek() -> void:
	for co: Array in [["22:00", 22.0, ["22:30", "03:35"], 26.5], ["22:00", 22.0, ["22:44"], 26.0 + 44.0 / 60.0], ["22:00", 22.0, ["00:17"], 27.0 + 17.0 / 60.0], ["22:00", 22.0, ["04:10", "02:05"], 26.0 + 5.0 / 60.0],
			["01:00", 25.0, ["06:22"], 30.0 + 22.0 / 60.0], ["05:54", 29.9, ["12:30"], 36.5], ["01:05", 25.0, ["01:20"], 26.5], ["23:00", 21.5, ["23:10"], 27.0 + 10.0 / 60.0], ["22:00", 26.75, ["00:17"], 28.25]]:
		var report := {"slept": co[0] + " až", "events": co[2].map(func(kdy: String) -> Dictionary: return {"time": kdy, "ok": false, "outage": true})}
		var kdy := H.Noc.vzbuzeni(report, co[1] * 60.0) / 60.0
		_over("servery usnuly %s, byt %.1f, výpadek %s: budí %.2f, má %.2f" % [co[0], co[1], co[2], kdy, co[3]], absf(kdy - co[3]) < 0.01)
	var h := _nova("odmitnout")
	_den(h, 2, 1.0)
	var v := h.spat(noci.rozbita_po_ranu)
	var spadla: Dictionary = noci.rozbita_po_ranu.events.filter(func(u: Dictionary) -> bool: return not u.ok)[0]
	_over("výpadek po šesté budí až po šesté (%s)" % v.kroky[1].cas, v.vzbuzen and v.kroky[1].cas.lpad(5, "0") == spadla.time)


## Ať jde spát kdykoli a výpadek přijde kdykoli, po klidné noci je na tom vždycky líp.
func _vypadek_nikdy_nepomuze() -> void:
	var nejmene := INF
	var kolik := 0
	var hodiny := func(m: float) -> String: return "%02d:%02d" % [int(m / 60.0) % 24, int(m) % 60]
	for usnul: int in range(20 * 60, 30 * 60, 23):
		for za: int in range(0, 480, 37):
			for zacatek: Array in [[100.0, 0.0], [60.0, 20.0], [12.0, 90.0], [1.0, 50.0]]:
				var h := _nova("odmitnout")
				h.tik(usnul - h.cas)
				h.usina = false
				h.energie = zacatek[0]
				h.stres = zacatek[1]
				var klid := H.nacti(h.uloz())
				var v := h.spat({"day": 1, "slept": hodiny.call(usnul) + " až", "events": [{"time": hodiny.call(usnul + za), "ok": false, "outage": true}]})
				if not v.get("vzbuzen", false) or not klid.spat().ok: continue
				kolik += 1
				nejmene = minf(nejmene, klid.energie - h.energie)
				if h.energie >= klid.energie or h.stres < klid.stres or h.nalada > klid.nalada:
					_over("usnul %s, výpadek za %d minut, začátek %s: energie %.1f proti klidným %.1f" % [hodiny.call(usnul), za, zacatek, h.energie, klid.energie], false)
	_over("výpadek vždycky stojí energii (nejméně %.1f, %d nocí)" % [nejmene, kolik], nejmene > 0.0 and kolik > 1000)


func _noc_po_pulnoci() -> void:
	for hodina: float in [0.5, 2.75, 4.0, 5.9]:
		var h := _nova("odmitnout")
		_den(h, 2, hodina)
		var usnul := h.cas
		var v := h.spat(noci.po_prvni_misi)
		_over("%s h: probudí se týž den do jedenácti" % hodina, h.den() == 2 and h.cas - usnul >= 3 * 60 and h.minuty() <= 11 * 60)
		_over("%s h: nejdřív se aspoň hodinu a půl spí" % hodina, v.vzbuzen and v.kroky[1].kdy - usnul >= 90.0)
		for i in v.kroky.size() - 1: _over("%s h: kroky jdou po sobě" % hodina, v.kroky[i + 1].kdy >= v.kroky[i].kdy)
	var brzo := _nova("odmitnout")
	brzo.spat(noci.po_prvni_misi)
	_over("kdo jde spát v sedm večer, vstává ráno, ne ve tři", brzo.den() == 2 and brzo.minuty() >= 390.0)


func _noc_podruhe() -> void:
	var h := _nova("odmitnout")
	h.spat()
	_den(h, 2, 15.0)
	_over("ve dne se do postele na noc nechodí", not h.spat().ok and not h.je_noc())
	_over("ani s reportem ze serverů", not h.spat(noci.po_prvni_misi).ok and h.den() == 2)
	_den(h, 2, 22.0)
	var v := h.spat(noci.po_prvni_misi)
	_over("večer už jo", v.ok and v.vzbuzen and h.den() == 3)
	h.energie = 100.0  # ať do večera nepadne dřív
	_den(h, 3, 22.0)
	var cas := h.cas
	_over("stejná noc podruhé neplatí", not h.spat(noci.po_prvni_misi).ok and h.cas == cas)
	for prijde: Array in [[10.0, &"klepe"], [8.0, &"pryc"]]:
		var pozde := _nova("odmitnout")
		pozde.energie = 100.0
		_den(pozde, 2, 2.0)
		pozde.plan = [{"cas": H.DEN + prijde[0] * 60.0, "co": "karel_synovec", "kdyz": ""}]
		pozde.spat()
		_over("kdo spí do deseti: návštěva v %d je %s" % prijde, pozde.hodiny() == "10:00" and pozde.kde_je_karel() == prijde[1])


func _vycerpani() -> void:
	var h := _nova("odmitnout")
	var usnul := []
	h.udalost.connect(func(u: Dictionary) -> void: if u.typ == &"usnul": usnul.append(h.cas))
	for i in 60 * 48:
		h.tik(1.0)
		if h.usina: break
	_over("bez spánku postava odpadne (den %d %s)" % [h.den(), h.hodiny()], h.usina and usnul.size() == 1 and h.energie == 0.0)
	var cas := h.cas
	h.tik(30.0)
	_over("a čas počká na spánek", h.cas == cas and usnul.size() == 1)
	_over("nic jiného než spát nejde", H.MISTA.all(func(m: String) -> bool: return h.mozne_akce(m).all(func(a: Dictionary) -> bool: return not a.jde)))
	var v := h.spat()
	_over("ve dne se vzbudí po pěti hodinách tam, kde usnula", v.ok and _jmena(v) == ["usnout", "probudit"] and v.kroky[0].misto == &"tady" and h.cas == cas + 300.0)
	_odpoj(h)
	_over("s trochou energie", h.energie > 15.0 and h.energie < 60.0 and not h.usina)
	# Scéna může spánek spustit rovnou ze signálu.
	var ze_signalu := _nova("odmitnout")
	ze_signalu.energie = 1.0
	ze_signalu.udalost.connect(func(u: Dictionary) -> void: if u.typ == &"usnul": ze_signalu.spat(noci.po_prvni_misi))
	for i in 60: ze_signalu.tik(1.0)
	_odpoj(ze_signalu)
	_over("usnutí v noci ze signálu, i s výpadkem", ze_signalu.den() == 2 and not ze_signalu.usina and ze_signalu.energie > 10.0)


func _usnuti_u_prace() -> void:
	var h := _nova("penize")
	h.energie = 15.5
	_den(h, 1, 19.75)
	h.energie = 15.5
	h.hlad = 0.0
	h.cas = 23.5 * 60.0
	var v := h.akce(&"prace")
	_over("kdo usne u práce, nemá ji hotovou", v.ok and v.usnul and h.usina and h.zakazka.hotovo == 0 and v.text == "")
	h.spat()
	h.energie = 14.0
	_over("bez energie se pracovat nedá a hra řekne proč", not h.akce(&"prace").ok and h.akce(&"prace").duvod != "")


# ---------------------------------------------------------------- terminálová hra

func _terminal() -> void:
	var h := _nova("odmitnout")
	var pred := h.stav()
	var cas := h.cas
	h.prijmi_udalosti([{"type": "step", "title": "Přihlas se na server"}])
	_over("krok bere čas a dá zkušenosti", h.cas == cas + 12.0 and h.zkusenosti > 0 and h.nalada >= pred.nalada)
	h.prijmi_udalosti([{"type": "step", "title": "Stáhni hru na server"}, {"type": "step", "title": "Spusť ji"}, {"type": "mission", "title": "U mě to funguje"},
		{"type": "skill", "title": "SSH", "id": "ssh"}, {"type": "skill", "title": "Linux", "id": "linux"}, {"type": "skill", "title": "Git", "id": "git"}])
	_over("po první misi úroveň 2 a drobné na kafe", h.uroven() == 2 and h.penize == pred.penize + 200)
	h.prijmi_udalosti([{"type": "mission", "title": "U mě to funguje"}])
	_over("mise dohraná podruhé už peníze nepřidá", h.penize == pred.penize + 200 and h.mise.size() == 1)
	var zkusenosti := h.zkusenosti
	h.prijmi_udalosti([{"type": "step", "title": "Spusť ji"}, {"type": "star", "title": "U mě to funguje: Bez nápovědy"}, {"type": "skill", "title": "SSH", "id": "ssh"}])
	_over("hvězda poprvé zkušenosti přidá, krok a dovednost podruhé ne", h.zkusenosti == zkusenosti + 20)
	h.prijmi_udalosti([{"type": "star", "title": "U mě to funguje: Bez nápovědy"}])
	_over("ani hvězda podruhé", h.zkusenosti == zkusenosti + 20)
	_over("úkol se odškrtne", Array(h.panel(4).polozky).any(func(u: Dictionary) -> bool: return u.id == "krypta" and u.stav == "hotovo"))
	h.prijmi_udalosti([null, 5, {}, {"type": "neznama"}, {"type": "night"}, {"type": "night", "report": "nic"}])
	h.energie = 3.0
	for i in 60: h.prijmi_udalosti([{"type": "step", "title": "x"}])
	_over("učení postavu nikdy nesloží", not h.usina and h.energie > 0.0 and h.energie <= 5.0)


# ---------------------------------------------------------------- ukládání

## Dva dny hraní, které začnou v libovolném místě rozhovoru nebo práce.
func _dohraj(h: H) -> void:
	_odpovez(h, "penize")
	if h.pizza: h.akce(&"pizza")
	h.spat(noci.po_prvni_misi)
	h.akce(&"varit")
	for i in 5: h.akce(&"prace")
	for i in 40: h.tik(7.3)


func _ulozeni() -> void:
	var h := H.new()
	for p in h.get_property_list():
		if p.usage & PROPERTY_USAGE_SCRIPT_VARIABLE and not p.name.begins_with("_"): _over("%s se ukládá" % p.name, H.TVAR.has(p.name))
	for bod in 4:
		if bod == 1: h.rozhovor()
		if bod == 2: h.rozhovor(); h.rozhovor(&"penize")
		if bod == 3: _odpovez(h, ""); h.akce(&"prace")
		var kopie := _pres_json(h)
		_over("bod %d: načte se" % bod, kopie != null)
		if kopie == null: continue
		_over("bod %d: beze změny" % bod, _stejne(h, kopie))
		_over("bod %d: rozhovor stojí na stejné větě" % bod, kopie.rozhovor_ted() == h.rozhovor_ted() and h.rozhovor_ted().is_empty() == (bod in [0, 3]))
		var original := H.nacti(h.uloz())
		_dohraj(original)
		_dohraj(kopie)
		_over("bod %d: pokračování dopadne stejně" % bod, _stejne(original, kopie) and original.den() == 2)
	var d := h.uloz()
	h.akce(&"prace")
	_over("uložený stav se hraním nemění", d.zakazka.hotovo == 1 and h.zakazka.hotovo == 2)


func _poskozeny_stav() -> void:
	for nesmysl: Variant in [null, [], "ahoj", 5, {}, {"verze": 1}]:
		_over("nesmysl %s vrátí null" % [nesmysl], H.nacti(nesmysl) == null)
	var h := H.new()
	h.rozhovor()
	h.rozhovor()
	h.rozhovor(&"penize")
	h.akce(&"nakup")
	h.kolikrat = {"okno": 2}
	var dobry := h.uloz()
	_over("neporušený projde", H.nacti(dobry) != null)
	for klic: String in dobry:
		var bez := dobry.duplicate(true)
		bez.erase(klic)
		_over("chybí %s" % klic, H.nacti(bez) == null)
		var prazdny := dobry.duplicate(true)
		prazdny[klic] = {}
		if klic not in H.NEMUSI_BYT and not (H.TVAR.get(klic) is Dictionary): _over("prázdné %s neprojde" % klic, H.nacti(prazdny) == null)
		for spatne: Variant in [null, "x", NAN, -7, 99999, [], [null], [{}], {"a": {}}, true]:
			var jiny := dobry.duplicate(true)
			jiny[klic] = spatne
			_prezije(jiny, "%s = %s" % [klic, spatne])
	# Totéž o patro níž.
	for klic: String in ["navsteva", "hovor", "zakazka"]:
		for vnitrni: String in dobry[klic]:
			for spatne: Variant in [null, "x", NAN, -7, 99999, []]:
				var jiny := dobry.duplicate(true)
				jiny[klic][vnitrni] = spatne
				_prezije(jiny, "%s.%s = %s" % [klic, vnitrni, spatne])
	for zmena: Array in [["verze", 2], ["energie", 101.0], ["hlad", -1.0], ["penize", -5], ["volba", "x"], ["cas", INF], ["navsteva", {}], ["plan", [{"cas": 1.0, "co": "x", "kdyz": ""}]]]:
		var jiny := dobry.duplicate(true)
		jiny[zmena[0]] = zmena[1]
		_over("%s = %s neprojde" % zmena, H.nacti(jiny) == null)


## Buď se stav odmítne, nebo se s ním dá hrát dál. Chybu skriptu by zachytil Hlidac.
func _prezije(d: Dictionary, co: String) -> void:
	var h := H.nacti(d)
	if h == null: return
	for i in range(2, 9): h.panel(i)
	h.ukol()
	_odpovez(h, "odklad")
	for i in 30:
		h.tik(60.0)
		if h.usina: h.spat()
	h.akce(&"prace")
	_over("%s: v mezích" % co, _v_mezich(h))


# ---------------------------------------------------------------- odolnost

func _bez_jidla_a_penez() -> void:
	var h := _nova("odmitnout")
	h.penize = 0
	h.zasoby = 0
	h.pizza = 0
	h.kafe = 0
	h.hlad = 0.0
	h.energie = 20.0
	h.stres = 100.0
	h.nalada = 0.0
	_over("nákup bez peněz řekne proč", not h.akce(&"nakup").ok)
	var nejvic_energie := 0.0
	for i in 14 * 24:
		if h.usina or (h.je_noc() and h.energie < 60.0): h.spat()
		while h.hlad < 40.0 and h.akce(&"zbytky").ok: pass
		if h.kde_je_karel() == &"klepe":
			h.akce(&"otevrit")
			_odpovez(h, "spravit")
		if not h.zakazka.is_empty(): h.akce(&"prace")
		h.tik(60.0)
		nejvic_energie = maxf(nejvic_energie, h.energie)
		if not _v_mezich(h): _over("v mezích", false)
	_over("ze dna se dá vyhrabat (energie %.0f, sytost %.0f, %d Kč)" % [nejvic_energie, h.hlad, h.penize], nejvic_energie > 80.0 and h.hlad > 15.0 and h.penize == 2000)


## Zmatený hráč: náhodné činnosti se semínkem. Hra musí mít vždycky co nabídnout a držet se v mezích.
func _nahodne_hrani() -> void:
	var konce := {}
	for seminko in 120:
		var r := RandomNumberGenerator.new()
		r.seed = seminko
		var h := H.new()
		var noc := 0
		for i in 400:
			if h.usina or (h.je_noc() and r.randf() < 0.15):
				var report := {}
				if r.randf() < 0.7:
					report = noci.values()[r.randi() % noci.size()].duplicate(true)
					noc += 1
					report.day = noc
				var v := h.spat(report)
				_over("semínko %d: usnout jde vždycky" % seminko, v.ok or not h.hovor.is_empty())
				if h.usina: _over("semínko %d: spánek vyčerpání vyřeší" % seminko, false)
				if v.ok and v.vzbuzen: _over("semínko %d: zásah vždycky stojí síly" % seminko, v.kroky[3].stav.energie < v.kroky[2].stav.energie or v.kroky[2].stav.energie == 0.0)
				elif v.ok: _over("semínko %d: noc bez zásahu energii nikdy nesníží" % seminko, h.energie >= v.kroky[0].stav.energie)
			var nabidka: Array[StringName] = []
			for misto in H.MISTA:
				for a in h.mozne_akce(misto): if a.jde: nabidka.append(a.id)
			if h.hovor.is_empty(): _over("semínko %d: pořád je co dělat" % seminko, h.usina or nabidka.size() >= 3)
			if nabidka and r.randf() < 0.6: h.akce(nabidka[r.randi() % nabidka.size()])
			var k := h.rozhovor() if r.randf() < 0.7 else h.rozhovor_ted()
			while k and not k.konec: k = h.rozhovor(k.volby[r.randi() % k.volby.size()].id if k.volby else &"")
			if r.randf() < 0.1: h.prijmi_udalosti([{"type": ["step", "mission", "star", "skill"][r.randi() % 4], "title": "t%d" % i}])
			h.tik(r.randf() * 40.0)
			if i % 40 == 0:
				h = _pres_json(h)
				if h == null:
					_over("semínko %d: uložení projde kdykoliv" % seminko, false)
					return
			if not _v_mezich(h):
				_over("semínko %d krok %d: v mezích %s" % [seminko, i, h.stav()], false)
				return
		for x: Dictionary in h.hotove: konce["%s %s" % [x.id, x.text]] = true
		_over("semínko %d: výpis sedí se zůstatkem" % seminko, h.pohyby.reduce(func(s: int, p: Dictionary) -> int: return s + p.castka, 4850) == h.penize)
	_over("zkouška prošla různé konce zakázek: %s" % [konce.keys()], konce.size() >= 6)


func _panely() -> void:
	for h: H in [H.new(), _nova("penize"), _nova("pizza")]:
		for i: int in [2, 3, 4, 6, 7, 8]:
			var p := h.panel(i)
			_over("panel %d má obsah, nebo větu" % i, p.polozky.is_empty() != p.prazdno.is_empty())
			for r: Dictionary in p.polozky: _over("panel %d: řádek má nadpis" % i, r.nadpis != "" and r.text != "" and r.has_all(["id", "podnadpis", "ikona", "stav"]))
	_over("miliony mají mezery všude", H.Panely.koruny(-1234567) == "−1\u00a0234\u00a0567\u00a0Kč")
	var h := H.new()
	_over("první úkol je Karel", h.ukol().nazev == "První zakázka" and h.ukol().kroky[0].text == "Promluv s Karlem" and h.ukol().odmena == "???")
	_over("jeden nepřečtený e-mail", h.neprectene(3) == 1 and h.neprectene(2) == 0 and h.panel(3).polozky[0].stav == "nove" and "1" in h.panel(3).popis)
	h.precti(3)
	_over("přečtený nesvítí", h.neprectene(3) == 0 and h.panel(3).polozky[0].stav == "" and h.panel(3).popis == "")
	_odpovez(h, "penize")
	_over("úkol má kroky, odměnu a termín", h.ukol().kroky.size() == 4 and h.ukol().odmena == "1\u00a0500\u00a0Kč" and h.ukol().termin == "Út 19:00")
	_over("výpis má zálohu", h.panel(7).polozky[0].stav == "+1\u00a0500\u00a0Kč" and h.panel(7).popis == "Zůstatek 6\u00a0350\u00a0Kč")
	_over("Karel si pamatuje dohodu", "3 000" in h.panel(8).polozky[0].text)


## Kolik skutečných minut zabere první večer s nocí a pak celé úterý při základní rychlosti (1 herní minuta za sekundu).
## Odhad: přesun a pohyb 8 s na činnost, 5 s na větu, 40 s na noc, první mise v terminálu 6 minut se zastaveným časem.
func _delka_hrani() -> void:
	var h := H.new()
	var sekundy := 5.0 * 4 + 6 * 60.0
	var tikni := func(minut: float) -> void: h.tik(minut)
	tikni.call(6.0)
	sekundy += 6.0
	_odpovez(h, "penize")
	h.prijmi_udalosti([{"type": "step", "title": "a"}, {"type": "step", "title": "b"}, {"type": "step", "title": "c"}, {"type": "mission", "title": "U mě to funguje"}])
	for id: StringName in [&"pizza", &"okno", &"prace"]:
		h.akce(id)
		tikni.call(6.0)
		sekundy += 8.0 + 6.0
	var zbyva := 22.75 * 60.0 - h.cas
	tikni.call(zbyva)
	sekundy += zbyva
	h.akce(&"lampy")
	h.spat(noci.po_prvni_misi)
	sekundy += 8.0 + 40.0
	var vecer := sekundy / 60.0
	for id: StringName in [&"kafe", &"varit", &"prace", &"prace", &"pizza", &"odpocinek", &"prace", &"okno", &"nakup"]:
		var v := h.akce(id)
		_over("běžný den: %s jde (%s)" % [id, v.duvod], v.ok)
		tikni.call(12.0)
		sekundy += 8.0 + 12.0
	_over("běžný hráč i po probuzené noci stihne termín", h.penize == 4850 + 200 + 3000 - 390 and h.den() == 2)
	zbyva = 1440.0 + 22.0 * 60.0 - h.cas
	tikni.call(zbyva)
	sekundy += zbyva
	print("    odhad: pondělí večer a noc %.1f min, s celým úterkem bez zrychlení %.1f min, k večeru energie %.0f" % [vecer, sekundy / 60.0, h.energie])
	_over("první den a noc se vejdou do 15 až 25 minut", sekundy / 60.0 >= 15.0 and sekundy / 60.0 <= 25.0)
