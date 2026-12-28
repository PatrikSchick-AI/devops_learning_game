class_name Hra
extends RefCounted
## Pravidla první hratelné části bez uzlů a bez grafiky. Nic není náhodné: stejné kroky dají vždy stejný výsledek.
## Čas `cas` je v minutách od pondělí 0:00. Signály se vyšlou až po dokončení volané funkce, takže v nich
## jde hru rovnou číst i znovu volat.

signal zmena
## `typ`: oznameni, zprava, posta, penize, karel, uroven, krok, zakazka, usnul, noc. Vždy má i `text` a `cas`, kdy se to stalo.
signal udalost(u: Dictionary)

const Obsah := preload("res://hra/obsah.gd")
const Noc := preload("res://hra/noc.gd")
const Panely := preload("res://hra/panely.gd")

const VERZE := 1
const DEN := 1440.0
const DNY: Array[String] = ["Pondělí", "Úterý", "Středa", "Čtvrtek", "Pátek", "Sobota", "Neděle"]
const MISTA: Array[String] = ["pocitac", "postel", "lednice", "sporak", "dvere", "gauc", "okno", "lampicka", "karel"]
const POTREBY: Array[String] = ["energie", "hlad", "nalada", "stres"]

## Co postava zrovna dělá: sama od sebe, činnost, spánek, nebo učení, při kterém nikdy neusne.
enum Jak { BDI, CINNOST, SPI, UCI_SE }

## Co může v uloženém stavu chybět: návštěva, rozhovor ani zakázka nemusí zrovna být.
const NEMUSI_BYT: Array[String] = ["navsteva", "hovor", "zakazka"]

## Uložený stav: jména proměnných a tvar hodnot. Prázdný slovník znamená libovolný obsah.
const TVAR := {
	"cas": 0.0, "energie": 0.0, "hlad": 0.0, "nalada": 0.0, "stres": 0.0,
	"penize": 0, "reputace": 0, "zkusenosti": 0, "vztah": 0,
	"zasoby": 0, "pizza": 0, "kafe": 0, "kav": 0, "kofein_do": 0.0, "okno_do": 0.0, "sviti": true, "usina": false,
	"volba": "", "posledni_noc": "", "kolikrat": {},
	"navsteva": {"rozhovor": "", "do": 0.0, "klepe": true},
	"hovor": {"uzel": "", "veta": 0},
	"zakazka": {"id": "", "hotovo": 0, "termin": 0.0, "odmena": 0, "zaloha": 0, "po_dodani": "", "po_terminu": ""},
	"plan": [{"cas": 0.0, "co": "", "kdyz": ""}],
	"zpravy": [{"kanal": "", "od": "", "predmet": "", "text": "", "cas": 0.0, "precteno": false}],
	"pohyby": [{"cas": 0.0, "castka": 0, "popis": ""}],
	"karel": [{"cas": 0.0, "text": ""}],
	"hotove": [{"cas": 0.0, "id": "", "povedlo_se": true, "text": ""}],
	"mise": [""],
}

var cas := 19 * 60 + 42.0
var energie := 83.0
## Sytost: víc je líp. V rozhraní se jmenuje Hlad.
var hlad := 46.0
var nalada := 92.0
## Naopak: víc je hůř.
var stres := 12.0
var penize := 4850
var reputace := 0
var zkusenosti := 0
var vztah := 55
var zasoby := 2
var pizza := 0
var kafe := 4
## Kolik kafí padlo od posledního spánku.
var kav := 0
var kofein_do := 0.0
var okno_do := 0.0
var sviti := true
## Došla energie. Čas stojí, dokud scéna nezavolá spat().
var usina := false
## Jak hráč poprvé odpověděl Karlovi: penize, pizza, odmitnout.
var volba := ""
var posledni_noc := ""
var kolikrat := {}
## Karel u dveří. `klepe` znamená, že jsou ještě zavřené.
var navsteva := {"rozhovor": "karel_prvni", "do": 21 * 60 + 30.0, "klepe": false}
var hovor := {}
var zakazka := {}
var plan := []
var zpravy := []
var pohyby := []
var karel := []
var hotove := []
var mise := []

var _fronta: Array[Dictionary] = []
var _zmeneno := false


func _init() -> void:
	_zprava("posta", Obsah.PRVNI_POSTA)
	_fronta.clear()


# ---------------------------------------------------------------- čtení

## Hodnoty pro rozhraní, klíče jako v Hud.nastav().
func stav() -> Dictionary:
	return {"energie": energie, "hlad": hlad, "nalada": nalada, "stres": stres, "penize": penize, "reputace": reputace,
		"uroven": uroven(), "den": DNY[(den() - 1) % 7], "cislo_dne": den(), "hodiny": hodiny()}


func den() -> int:
	return int(cas / DEN) + 1


## Minuty od půlnoci.
func minuty() -> float:
	return fmod(cas, DEN)


func hodiny(kdy := cas) -> String:
	var m := int(fmod(kdy, DEN))
	@warning_ignore("integer_division")
	return "%d:%02d" % [m / 60, m % 60]


## Od sedmi večer do šesti ráno se spí na celou noc a scéna si má předem říct terminálové hře o report.
func je_noc() -> bool:
	return minuty() >= 19 * 60 or minuty() < 6 * 60


## Na další úroveň je potřeba vždy o stovku víc než na předchozí.
func uroven() -> int:
	var u := 1
	var zbyva := zkusenosti
	while zbyva >= u * 100:
		zbyva -= u * 100
		u += 1
	return u


## Kde je Karel: `pryc`, `klepe` za zavřenými dveřmi, nebo `dvere`, když stojí v otevřených.
func kde_je_karel() -> StringName:
	if navsteva.is_empty(): return &"pryc"
	return &"klepe" if navsteva.klepe else &"dvere"


func ma_karel_pizzu() -> bool:
	return not navsteva.is_empty() and Obsah.ROZHOVORY[navsteva.rozhovor].get("pizza", false)


func panel(cislo: int) -> Dictionary:
	return Panely.panel(self, cislo)


## Karta aktivního úkolu: nazev, kroky a odmena pro Hud.ukol().
func ukol() -> Dictionary:
	return Panely.ukoly(self)[0]


func neprectene(cislo: int) -> int:
	return zpravy.filter(func(z: Dictionary) -> bool: return z.kanal == Panely.KANALY.get(cislo, "") and not z.precteno).size()


## Hráč si otevřel telefon (2) nebo poštu (3).
func precti(cislo: int) -> void:
	for z: Dictionary in zpravy:
		if z.kanal == Panely.KANALY.get(cislo, "") and not z.precteno:
			z.precteno = true
			_zmeneno = true
	_vypust()


# ---------------------------------------------------------------- čas a potřeby

func tik(minut: float) -> void:
	if not is_finite(minut) or minut <= 0.0 or usina or not hovor.is_empty(): return
	var pred := int(cas)
	_posun(minut, Jak.BDI)
	if int(cas) != pred: _zmeneno = true
	_vypust()


## Posune čas po nejvýš minutových krocích. Vrátí false, když postava cestou usnula vyčerpáním.
func _posun(minut: float, jak: Jak, kvalita := 1.0, strop := 100.0) -> bool:
	var cil := cas + minut
	while cas < cil:
		var krok := minf(cil - cas, 1.0)
		if not plan.is_empty(): krok = clampf(plan[0].cas - cas, 0.0, krok)
		cas += krok
		_potreby(krok / 60.0, jak, kvalita, strop)
		while not plan.is_empty() and plan[0].cas <= cas:
			var p: Dictionary = plan.pop_front()
			if p.kdyz == "" or zakazka.get("id", "") == p.kdyz: _nasledek(p.co)
		if not zakazka.is_empty() and cas >= zakazka.termin: _po_terminu()
		if jak == Jak.BDI and not navsteva.is_empty() and cas >= navsteva.do: _navsteva_vzdala()
		if energie <= 0.0 and (jak == Jak.BDI or jak == Jak.CINNOST):
			usina = true
			_ohlas("usnul", "Vypnul ses jak notebook na jednom procentu.")
			return false
	return true


## Co s postavou udělá zadaný počet hodin.
func _potreby(h: float, jak: Jak, kvalita: float, strop: float) -> void:
	if jak == Jak.SPI:
		if energie < strop: energie = minf(energie + 10.0 * kvalita * h, strop)
		_zmen("hlad", -2.5 * h)
		_zmen("nalada", 0.5 * h)
		_zmen("stres", -2.0 * h)
		return
	var hodina := minuty() / 60.0
	var hladovi := hlad < 15.0
	_zmen("energie", -(3.0 + (4.0 if hodina >= 23.0 or hodina < 6.0 else 0.0) + (2.5 if hladovi else 0.0)) * h)
	_zmen("hlad", -5.0 * h)
	_zmen("nalada", -(2.0 + (3.0 if hladovi else 0.0) + (2.0 if stres > 70.0 else 0.0) + (2.0 if energie < 15.0 else 0.0)) * h)
	var spech: bool = not zakazka.is_empty() and zakazka.termin - cas < 240.0
	_zmen("stres", (-0.8 + (3.0 if spech else 0.0) + (2.5 if hladovi else 0.0)) * h)


func _zmen(potreba: String, o: float) -> void:
	set(potreba, clampf(get(potreba) + o, 0.0, 100.0))


# ---------------------------------------------------------------- činnosti

## Nabídka u místa: id, nazev, minut, jde a duvod, proč teď ne.
func mozne_akce(misto: StringName) -> Array[Dictionary]:
	var ven: Array[Dictionary] = []
	for id: String in Obsah.AKCE:
		if Obsah.AKCE[id].misto != String(misto) or not _nabizi_se(id): continue
		var duvod := _proc_ne(id)
		ven.append({"id": StringName(id), "nazev": _nazev(id), "minut": _delka(id), "jde": duvod == "", "duvod": duvod})
	return ven


## Provede činnost najednou i s časem, který zabere. `zmeny` je skutečný rozdíl hodnot před a po.
## `otevri` říká scéně, co následuje: terminal, rozhovor, nebo noc (zavolat spat()).
func akce(id: StringName) -> Dictionary:
	var jmeno := String(id)
	if not Obsah.AKCE.has(jmeno) or not _nabizi_se(jmeno):
		return {"ok": false, "id": id, "duvod": "Tohle tu teď udělat nejde."}
	var a: Dictionary = Obsah.AKCE[jmeno]
	var duvod := _proc_ne(jmeno)
	if duvod: return {"ok": false, "id": id, "duvod": duvod}
	var pred := _hodnoty()
	var ven := {"ok": true, "id": id, "duvod": "", "misto": StringName(a.misto), "pohyb": StringName(a.pohyb), "minut": _delka(jmeno),
		"od": hodiny(), "otevri": StringName(a.get("otevri", "")), "text": ""}
	if jmeno == "zdrimnout": _posun(ven.minut, Jak.SPI, _kvalita_spanku(false))
	elif ven.minut > 0: _posun(ven.minut, Jak.CINNOST)
	# Kdo u toho usnul, ten to nedodělal.
	if not usina: ven.text = _dokonci(jmeno, a)
	_pockej()
	ven.merge({"do": hodiny(), "usnul": usina, "zmeny": _rozdil(pred)})
	_zmeneno = true
	_vypust()
	return ven


func _nabizi_se(id: String) -> bool:
	match id:
		"pizza": return pizza > 0
		"zbytky": return zasoby == 0 and pizza == 0
		"spat": return je_noc()
		"zdrimnout": return not je_noc()
		"prace": return not zakazka.is_empty()
		"promluvit": return kde_je_karel() == &"dvere"
	return true


## Proč to teď nejde, nebo prázdný text.
func _proc_ne(id: String) -> String:
	if usina: return "Spíš."
	if not hovor.is_empty(): return "Nejdřív to dořekni s Karlem."
	match id:
		"pizza", "jidlo", "zbytky", "varit":
			if id in ["jidlo", "varit"] and zasoby == 0: return "Lednice zeje prázdnotou."
			if hlad > 92.0: return "Už by se do tebe nic nevešlo."
		"nakup":
			if plan.any(func(p: Dictionary) -> bool: return p.co == "donaska"): return "Kurýr už jede."
			if zasoby >= 8: return "Lednice praská ve švech."
			if penize < Obsah.AKCE.nakup.cena: return "Na to nemáš. Účet se směje první."
		"kafe":
			if kafe == 0: return "Kafe došlo. Tohle je skutečnej incident."
		"okno":
			if cas < okno_do: return "Holub je pořád na svým místě. Dej tomu chvilku."
		"prace":
			if energie < 15.0: return "Čteš ten samej řádek počtvrtý. Vyspi se, nebo do sebe aspoň hoď kafe."
		"otevrit":
			if kde_je_karel() == &"pryc": return "Za dveřma nikdo není. Jen chodba a cizí kolo."
			if kde_je_karel() == &"dvere": return "Je otevřeno a stojí v nich Karel."
	return ""


func _nazev(id: String) -> String:
	match id:
		"nakup": return "Objednat nákup za %d Kč" % Obsah.AKCE.nakup.cena
		"lampy": return "Zhasnout" if sviti else "Rozsvítit"
		"prace":
			var z: Dictionary = Obsah.ZAKAZKY[zakazka.id]
			return "%s: %s (%d/%d)" % [z.nazev, z.kroky[zakazka.hotovo], zakazka.hotovo + 1, z.kroky.size()]
	return Obsah.AKCE[id].nazev


## Unavenému, hladovému nebo vystresovanému jde práce pomaleji. Tudy se probdělá noc dostane až k termínu.
func _delka(id: String) -> int:
	var minut: int = Obsah.AKCE[id].minut
	if id != "prace": return minut
	return roundi(minut * (1.0 + (0.25 if energie < 35.0 else 0.0) + (0.15 if hlad < 20.0 else 0.0) + (0.15 if stres > 70.0 else 0.0) + (0.15 if nalada < 25.0 else 0.0)))


func _dokonci(id: String, a: Dictionary) -> String:
	for klic: String in a.get("zmeny", {}): _zmen(klic, a.zmeny[klic])
	if a.has("bere"): set(a.bere, get(a.bere) - 1)
	match id:
		"nakup":
			_plat(-a.cena, "Nákup až ke dveřím")
			_naplanuj({"cas": cas + 45.0, "co": "donaska"})
		"kafe":
			_zmen("energie", Obsah.KAFE_ENERGIE[mini(kav, Obsah.KAFE_ENERGIE.size() - 1)])
			kav += 1
			kofein_do = cas + 360.0
			return a.texty[mini(kav, a.texty.size()) - 1]
		"okno": okno_do = cas + 60.0
		"lampy":
			sviti = not sviti
			return "Světlo. Hned je vidět ten bordel." if sviti else "Tma. Nepořádek zmizel, problém vyřešen."
		"otevrit": navsteva.klepe = false
		"prace": return _sezeni()
	if not a.has("texty"): return ""
	kolikrat[id] = int(kolikrat.get(id, 0)) + 1
	return a.texty[(kolikrat[id] - 1) % a.texty.size()]


## Jedno sezení na zakázce. Po posledním se rovnou odevzdá.
func _sezeni() -> String:
	if zakazka.is_empty(): return "Než jsi to dodělal, už o to nikdo nestál."
	var z: Dictionary = Obsah.ZAKAZKY[zakazka.id]
	var krok: String = z.kroky[zakazka.hotovo]
	zakazka.hotovo += 1
	_ohlas("krok", krok)
	_zkus(20)
	if zakazka.hotovo < z.kroky.size(): return "%s: hotovo (%d/%d)." % [krok, zakazka.hotovo, z.kroky.size()]
	var dodano := zakazka
	_konec_zakazky(true, "Dodáno")
	if dodano.odmena > 0: _plat(dodano.odmena, z.nazev)
	_zkus(60)
	# Klepal kvůli termínu, a ono to mezitím jede.
	if navsteva.get("rozhovor", "") == "karel_termin": _karel_odesel()
	_nasledek(dodano.po_dodani)
	return "%s: hotovo a odevzdáno." % z.nazev


# ---------------------------------------------------------------- Karel, zakázky a následky

## Začne rozhovor, nebo ho posune: bez volby na další větu, s volbou na zvolenou odpověď.
## Vrací krok pro rozhraní, po poslední větě krok s `konec`. Prázdný slovník: není s kým mluvit.
func rozhovor(odpoved: StringName = &"") -> Dictionary:
	if kde_je_karel() != &"dvere" or usina: return {}
	var uzly: Dictionary = Obsah.ROZHOVORY[navsteva.rozhovor].uzly
	if hovor.is_empty():
		hovor = {"uzel": Obsah.ROZHOVORY[navsteva.rozhovor].start, "veta": 0}
	elif hovor.veta < uzly[hovor.uzel].vety.size() - 1:
		hovor.veta += 1
	elif not uzly[hovor.uzel].has("volby"):
		return _konec_hovoru()
	else:
		for v: Dictionary in uzly[hovor.uzel].volby:
			if v.id != String(odpoved): continue
			hovor = {"uzel": v.uzel, "veta": 0}
			_nasledek(uzly[v.uzel].nasledek)
			break
	_zmeneno = true
	_vypust()
	return rozhovor_ted()


## Věta, u které rozhovor stojí. Po načtení uložené hry ji rozhraní ukáže znovu.
func rozhovor_ted() -> Dictionary:
	if hovor.is_empty(): return {}
	var uzel: Dictionary = Obsah.ROZHOVORY[navsteva.rozhovor].uzly[hovor.uzel]
	var volby: Array[Dictionary] = []
	if hovor.veta == uzel.vety.size() - 1:
		for v: Dictionary in uzel.get("volby", []): volby.append({"id": StringName(v.id), "text": v.text, "napoveda": v.napoveda})
	return {"kdo": uzel.vety[hovor.veta][0], "text": uzel.vety[hovor.veta][1], "volby": volby, "pohyb": &"mluvi", "konec": false}


func _konec_hovoru() -> Dictionary:
	var dal := ma_karel_pizzu()
	hovor = {}
	_karel_odesel()
	_zmeneno = true
	_vypust()
	return {"kdo": "", "text": "", "volby": [] as Array[Dictionary], "pohyb": &"dava" if dal else &"mava", "konec": true}


func _karel_odesel() -> void:
	var necha := ma_karel_pizzu()
	navsteva = {}
	if necha: pizza += 3
	_ohlas("karel", "Karel ti nechal pizzu a šel." if necha else "Karel odešel.", {"kde": &"odchazi", "pizza": necha})


## Karel to u dveří vzdal, nebo sis šel lehnout.
func _navsteva_vzdala() -> void:
	var nechal: String = Obsah.ROZHOVORY[navsteva.rozhovor].nechal
	_karel_odesel()
	_nasledek(nechal)


## Dlouhá činnost Karla u dveří nevyžene, po ní má hráč ještě půl hodiny.
func _pockej() -> void:
	if not navsteva.is_empty(): navsteva.do = maxf(navsteva.do, cas + 30.0)


func _po_terminu() -> void:
	var co: String = zakazka.po_terminu
	# Odklad posune termín hned, aby stejný termín nenastal v další minutě znovu.
	if Obsah.NASLEDKY[co].has("odklad"):
		zakazka.termin += DEN
		zakazka.po_terminu = Obsah.NASLEDKY[co].odklad
	_nasledek(co)


func _konec_zakazky(povedlo_se: bool, text: String) -> void:
	hotove.append({"cas": cas, "id": zakazka.id, "povedlo_se": povedlo_se, "text": text})
	_ohlas("zakazka", "%s: %s" % [Obsah.ZAKAZKY[zakazka.id].nazev, text], {"id": zakazka.id, "povedlo_se": povedlo_se})
	zakazka = {}


## Přečte jeden záznam z Obsah.NASLEDKY a provede ho.
func _nasledek(id: String) -> void:
	var n: Dictionary = Obsah.NASLEDKY[id]
	for klic: String in POTREBY:
		if n.has(klic): _zmen(klic, n[klic])
	for klic: String in ["zasoby", "kafe"]:
		if n.has(klic): set(klic, get(klic) + n[klic])
	if n.has("reputace"): reputace = clampi(reputace + n.reputace, -100, 100)
	if n.has("vztah"): vztah = clampi(vztah + n.vztah, 0, 100)
	if n.has("volba"): volba = n.volba
	if n.has("penize"): _plat(n.penize, n.za)
	if n.has("vratka"): _plat(-mini(n.vratka, penize), n.za)
	if n.has("zapis"): karel.append({"cas": cas, "text": n.zapis})
	if n.has("sleva") and not zakazka.is_empty(): zakazka.odmena = maxi(zakazka.odmena - n.sleva, 0)
	if n.has("zruseno") and not zakazka.is_empty(): _konec_zakazky(false, n.zruseno)
	if n.has("zakazka"):
		var z: Dictionary = n.zakazka
		zakazka = {"id": z.id, "hotovo": 0, "termin": _dne(z.dni, 19.0), "odmena": z.odmena, "zaloha": z.zaloha, "po_dodani": z.hotovo, "po_terminu": z.po_terminu}
	for p: Dictionary in n.get("plan", []): _naplanuj({"cas": cas + p.za_minut if p.has("za_minut") else _dne(p.dni, p.hodina), "co": p.co, "kdyz": p.get("kdyz", "")})
	if n.has("navsteva"):
		navsteva = {"rozhovor": n.navsteva.rozhovor, "do": cas + n.navsteva.ceka, "klepe": true}
		_ohlas("karel", n.text, {"kde": &"klepe"})
	elif n.has("text"): _ohlas("oznameni", n.text)
	if n.has("zprava"): _zprava("telefon", n.zprava)
	if n.has("posta"): _zprava("posta", n.posta)
	_zmeneno = true


func _naplanuj(p: Dictionary) -> void:
	p.merge({"kdyz": ""})
	plan.append(p)
	plan.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.cas < b.cas)


## Hodina v den počítaný od dneška.
func _dne(za_dni: int, hodina: float) -> float:
	return (den() - 1 + za_dni) * DEN + hodina * 60.0


func _zprava(kanal: String, z: Dictionary) -> void:
	zpravy.append({"kanal": kanal, "od": z.od, "predmet": z.get("predmet", ""), "text": z.text, "cas": cas, "precteno": false})
	_ohlas("zprava" if kanal == "telefon" else "posta", z.text if kanal == "telefon" else z.predmet, {"od": z.od})


func _plat(castka: int, popis: String) -> void:
	if castka == 0: return
	penize += castka
	pohyby.append({"cas": cas, "castka": castka, "popis": popis})
	_ohlas("penize", popis, {"castka": castka})


func _zkus(kolik: int) -> void:
	var pred := uroven()
	zkusenosti += kolik
	if uroven() > pred: _ohlas("uroven", "Úroveň %d. Oficiálně umíš víc než včera." % uroven(), {"uroven": uroven()})


# ---------------------------------------------------------------- noc

## Uspí postavu a vrátí `kroky`, které scéna přehraje. Stav hry je po návratu už ranní, proto každý krok nese
## čas a hodnoty pro rozhraní ze svého začátku a `minut`, jak dlouho trvá do dalšího kroku.
## `report` je noční report z terminálové hry, nebo {}.
## Večer a po půlnoci se spí do rána, vyčerpaná postava ve dne odpadne na pět hodin.
func spat(report: Dictionary = {}) -> Dictionary:
	var otisk := Noc.otisk(report)
	if not hovor.is_empty(): return {"ok": false, "duvod": "Nejdřív to dořekni s Karlem.", "kroky": []}
	if otisk and otisk == posledni_noc: return {"ok": false, "duvod": "Tuhle noc už máš za sebou.", "kroky": []}
	if not je_noc() and not usina: return {"ok": false, "duvod": "Ve dne se nespí. Ve dne se nanejvýš zdřímne.", "kroky": []}
	if not navsteva.is_empty(): _navsteva_vzdala()
	var odpadl := usina
	usina = false
	if otisk: posledni_noc = otisk

	var noc := je_noc()
	var misto := &"tady" if odpadl else &"postel"
	var s_kafem := cas < kofein_do
	var kvalita := _kvalita_spanku(odpadl)
	var strop := 40.0 + 60.0 * kvalita
	var rano := _rano() if noc else cas + 300.0
	var spatne := Noc.vypadky(report)
	var klid := energie + 10.0 * kvalita * (rano - cas) / 60.0  # víc by nedal ani nerušený spánek
	var kroky: Array[Dictionary] = [_krok(&"usnout", misto, &"lezi" if odpadl else &"lehni",
		"Usnul jsi, kde jsi zrovna byl. Záda ti to ráno připomenou." if odpadl else "Spíš při rozsvíceným. Mozek si myslí, že je pořád směna." if sviti else "Hlava na polštáři. Konečně.")]
	if not spatne.is_empty():
		# Přerušený spánek nedobije: před výpadkem chybí ta druhá půlka noci, po něm už se spí mizerně.
		_posun(Noc.vzbuzeni(report, cas) - cas, Jak.SPI, kvalita, minf(klid, minf(strop, 75.0)))  # výpadek k polednímu smí spánek prodloužit, ale ne vylepšit
		kroky.append(_krok(&"vzbudit", misto, &"vstan_z_postele", "Pepa69: Vole, spíš? Ono to nejede."))
		kroky.append(_krok(&"zasah", &"pocitac", &"pise", "Jedno oko otevřený, nahazuješ to ručně. Drží to na izolepě, pořádná oprava čeká v terminálu."))
		_posun(30.0 + 10.0 * mini(spatne.size(), 3), Jak.UCI_SE)
		_zmen("energie", -10.0)
		_zmen("nalada", -12.0)
		_zmen("stres", 18.0)
		kroky.append(_krok(&"znovu_usnout", &"postel", &"lehni", "Zpátky do postele. Srdce ti ještě běží na produkci."))
		misto = &"postel"
		kvalita *= 0.5
		strop = minf(strop, 62.0)
		rano = maxf(rano, cas + 60.0)
	_posun(rano - cas, Jak.SPI, kvalita, strop)
	kav = 0
	# Kdo klepal, když postava spala, ten to vzdal. Kdo zrovna přišel, ještě počká.
	if noc and not navsteva.is_empty() and navsteva.do <= cas: _navsteva_vzdala()
	_pockej()
	if otisk: _zprava("posta", {"od": "Noční hlídka Krypty", "predmet": "Klidná noc" if spatne.is_empty() else "Noc s výpadkem", "text": Noc.hlaseni(report)})
	kroky.append(_krok(&"rano" if noc else &"probudit", misto, &"vstan_z_postele", _ranni_text(noc, odpadl, not spatne.is_empty(), s_kafem)))
	for i in kroky.size() - 1: kroky[i].minut = roundi(kroky[i + 1].kdy - kroky[i].kdy)
	_zmeneno = true
	_vypust()
	return {"ok": true, "duvod": "", "kroky": kroky, "vzbuzen": not spatne.is_empty()}


## Osm hodin, ale nikdy nevstává před půl sedmou ani po desáté.
func _rano() -> float:
	var pulnoc := floorf((cas + 720.0) / DEN) * DEN
	return clampf(cas + 480.0, pulnoc + 390.0, pulnoc + 600.0)


## Jak moc se postava vyspí: 1 úplně, horší s kafem v krvi, o hladu, ve stresu, při světle a mimo postel.
func _kvalita_spanku(odpadl: bool) -> float:
	var k := 1.0
	if cas < kofein_do: k -= 0.25
	if hlad < 20.0: k -= 0.2
	if stres > 60.0: k -= 0.2
	if sviti: k -= 0.05
	if odpadl: k -= 0.15
	return maxf(k, 0.4)


func _krok(jmeno: StringName, misto: StringName, pohyb: StringName, text: String) -> Dictionary:
	return {"krok": jmeno, "kdy": cas, "cas": hodiny(), "minut": 0, "misto": misto, "pohyb": pohyb, "text": text, "stav": stav()}


func _ranni_text(noc: bool, odpadl: bool, vzbuzen: bool, s_kafem: bool) -> String:
	if not noc:
		var tma := fposmod(cas, DEN) >= 18 * 60
		return "Probudil ses s otiskem podlahy na tváři. " + ("Venku je tma, ale ráno to není." if tma else "Venku je pořád den.")
	if vzbuzen: return "Budík. Cítíš se jak server po tvrdým restartu."
	if odpadl: return "Ráno. Krk nejde otočit doleva. Doprava taky ne."
	if hlad < 15.0: return "Vzbudil tě vlastní žaludek. Byl dost konkrétní."
	if s_kafem: return "Ráno. To večerní kafe byla blbost a tělo to ví."
	return "Ráno. Nikdo nevolal, nic nehoří. Takhle nějak si to lidi představujou."


# ---------------------------------------------------------------- terminálová hra

## Události z progress(): step, mission, star a skill. Noc si přebírá režie sama. Dolary firmy se sem nepřenášejí.
## Učení bere čas i síly, ale nikdy postavu nesloží: na YAML má mít hráč klid.
func prijmi_udalosti(udalosti: Array) -> void:
	for u: Variant in udalosti:
		if not u is Dictionary: continue
		var nazev := str(u.get("title", ""))
		match u.get("type", ""):
			"step":
				var pred := energie
				_posun(12.0, Jak.UCI_SE)
				energie = maxf(energie, minf(pred, 5.0))
				_zmen("nalada", 2.0)
				if _poprve(u): _zkus(10)
			"mission":
				_zmen("nalada", 8.0)
				_zmen("stres", -5.0)
				# Mise vrácená na začátek a dohraná znovu už nevydělává.
				if nazev in mise:
					_ohlas("oznameni", "Mise „%s“ znovu hotová." % nazev)
					continue
				mise.append(nazev)
				_plat(200, "Kluci z Krypty: na kafe")
				_ohlas("oznameni", "Mise „%s“ hotová. Kluci se ti složili na kafe." % nazev)
				_zkus(50)
			"star":
				_zmen("nalada", 3.0)
				if _poprve(u): _zkus(20)
			"skill":
				_ohlas("oznameni", "Nová dovednost: %s" % nazev)
				if _poprve(u): _zkus(15)
	_pockej()
	_zmeneno = true
	_vypust()


## Vrácená mise se dá hrát pořád dokola, ale zkušenosti přidá každá věc jen jednou.
func _poprve(u: Dictionary) -> bool:
	var klic := "%s %s" % [u.type, u.get("title", "")]
	if kolikrat.has(klic): return false
	kolikrat[klic] = 1
	return true


# ---------------------------------------------------------------- signály

func _ohlas(typ: String, text: String, dalsi: Dictionary = {}) -> void:
	var u := {"typ": StringName(typ), "text": text, "cas": cas}
	u.merge(dalsi)
	_fronta.append(u)


func _vypust() -> void:
	if _zmeneno:
		_zmeneno = false
		zmena.emit()
	while not _fronta.is_empty(): udalost.emit(_fronta.pop_front())


func _hodnoty() -> Dictionary:
	return {"energie": energie, "hlad": hlad, "nalada": nalada, "stres": stres, "penize": penize, "reputace": reputace}


func _rozdil(pred: Dictionary) -> Dictionary:
	var ven := {}
	for klic: String in pred:
		var o := roundi(get(klic) - pred[klic])
		if o != 0: ven[klic] = o
	return ven


# ---------------------------------------------------------------- ukládání

func uloz() -> Dictionary:
	var d := {"verze": VERZE}
	for klic: String in TVAR:
		var h: Variant = get(klic)
		d[klic] = h.duplicate(true) if h is Dictionary or h is Array else h
	return d


## Cizí, starší nebo poškozená data vrátí null.
static func nacti(d: Variant) -> Hra:
	if not d is Dictionary or not _cislo(d.get("verze")) or int(d.verze) != VERZE: return null
	var h: Hra = new()
	for klic: String in TVAR:
		var v: Variant = _prevezmi(TVAR[klic], d.get(klic))
		if v == null and klic in NEMUSI_BYT and d.get(klic) is Dictionary and d[klic].is_empty(): v = {}
		if v == null: return null
		h.set(klic, v)
	return h if h._dava_smysl() else null


## Kopie hodnoty ve tvaru vzoru, nebo null. JSON dělá ze všech čísel desetinná, tady se celá zase zaokrouhlí.
static func _prevezmi(vzor: Variant, v: Variant) -> Variant:
	match typeof(vzor):
		TYPE_BOOL: return v if v is bool else null
		TYPE_STRING: return str(v) if v is String or v is StringName else null
		TYPE_FLOAT: return float(v) if _cislo(v) else null
		TYPE_INT: return int(v) if _cislo(v) and absf(v) < 1e9 and float(v) == floorf(v) else null
		TYPE_ARRAY:
			if not v is Array: return null
			var pole := []
			for prvek: Variant in v:
				var p: Variant = _prevezmi(vzor[0], prvek)
				if p == null: return null
				pole.append(p)
			return pole
		TYPE_DICTIONARY:
			if not v is Dictionary: return null
			if vzor.is_empty(): return v.duplicate(true)
			var ven := {}
			for klic: String in vzor:
				var p: Variant = _prevezmi(vzor[klic], v.get(klic))
				if p == null: return null
				ven[klic] = p
			return ven
	return null


static func _cislo(v: Variant) -> bool:
	return (v is int or v is float) and is_finite(v)


## Sedí tvar, ale sedí i obsah? Odkazy do Obsahu musí existovat a hodnoty být v mezích.
func _dava_smysl() -> bool:
	for klic in POTREBY:
		if get(klic) < 0.0 or get(klic) > 100.0: return false
	for klic: String in ["penize", "zkusenosti", "zasoby", "pizza", "kafe", "kav"]:
		if get(klic) < 0: return false
	if cas < 0.0 or cas > 1e7 or absi(reputace) > 100 or vztah < 0 or vztah > 100: return false
	if volba not in ["", "penize", "pizza", "odmitnout"]: return false
	if not kolikrat.values().all(_cislo): return false
	if not navsteva.is_empty() and not Obsah.ROZHOVORY.has(navsteva.rozhovor): return false
	if not hovor.is_empty():
		if kde_je_karel() != &"dvere": return false
		var uzel: Dictionary = Obsah.ROZHOVORY[navsteva.rozhovor].uzly.get(hovor.uzel, {})
		if uzel.is_empty() or hovor.veta < 0 or hovor.veta >= uzel.vety.size(): return false
	if not zakazka.is_empty():
		var z: Dictionary = Obsah.ZAKAZKY.get(zakazka.id, {})
		if z.is_empty() or zakazka.hotovo < 0 or zakazka.hotovo >= z.kroky.size() or zakazka.odmena < 0: return false
		if not Obsah.NASLEDKY.has(zakazka.po_dodani) or not Obsah.NASLEDKY.has(zakazka.po_terminu): return false
	if not hotove.all(func(x: Dictionary) -> bool: return Obsah.ZAKAZKY.has(x.id)): return false
	if not plan.all(func(p: Dictionary) -> bool: return Obsah.NASLEDKY.has(p.co)): return false
	plan.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.cas < b.cas)
	return true
