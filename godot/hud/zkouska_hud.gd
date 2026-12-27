extends Node
## Zkušební scéna rozhraní. Každá metoda ze STAVY nastaví jeden stav; fotí je zkouska_stavu.gd
## a umí je i foto.gd jako čtvrtý parametr. Pozadí res://pozadi.png leží jen ve zkušebním projektu.

const POZADI := "res://pozadi.png"
## Body na pozadí 1920×1080.
const HRAC := Vector2(1107, 308)
const KAREL := Vector2(1657, 278)
const POCITAC := Vector2(1205, 300)
const STAVY: Array[String] = ["vychozi", "dlouha_replika", "hrac_mluvi", "volby_tri", "volby_napovedy", "volby_ctyri", "ukol_kroky", "ukol_dlouhy",
	"posta", "lide", "penezenka", "dlouhy_seznam", "prazdny_panel", "oznameni", "popisek", "popisek_kraj", "nabidka", "nabidka_kraj",
	"cinnost", "najeti", "cil_pocitac", "bez_cile", "napoveda", "spanek", "budik", "budik_dlouhy", "report", "report_klid", "krajni_hodnoty", "vsechno", "svetle"]

const DLOUHY := "Potřeboval bych, aby se zákazníci mohli objednat sami, aby jim den předem přišla zpráva a aby mi to neplivlo dva lidi na jednu hodinu, protože to se mi teď v sešitu stává obden a Libuška z toho má nervy."

@onready var hud: CanvasLayer = $Hud
@onready var _pozadi: TextureRect = $Pozadi

## Co propadlo rozhraním až do světa: kliknutí a klávesy.
var svet: Array[String] = []
## Signály rozhraní v pořadí, jak přišly.
var signaly: Array[String] = []


func _ready() -> void:
	if ResourceLoader.exists(POZADI):
		_pozadi.texture = load(POZADI)
	for s: String in ["promluvit", "dal", "report_zavren", "budik_vypnut"]:
		hud.connect(s, func() -> void: signaly.append(s))
	for s: String in ["akce", "rychlost_zmenena", "zvoleno", "panel_zavren", "akce_mista"]:
		hud.connect(s, func(hodnota: Variant) -> void: signaly.append("%s %s" % [s, hodnota]))
	hud.connect("panel_akce", func(panel: int, polozka: Variant, akce: Variant) -> void: signaly.append("panel_akce %s %s %s" % [panel, polozka, akce]))
	vychozi()


func _process(_delta: float) -> void:
	hud.znacky(HRAC, KAREL, true, POCITAC)


func _unhandled_input(u: InputEvent) -> void:
	if u is InputEventMouseButton and u.pressed:
		svet.append("mys %d" % u.button_index)
	elif u is InputEventKey and u.pressed and not u.echo:
		svet.append("klavesa %s" % OS.get_keycode_string(u.physical_keycode))


## Obraz schválený v LIN-360.
func vychozi() -> void:
	_hodnoty()
	hud.ukol("První zakázka", [{"text": "Promluv s Karlem", "hotovo": false}] as Array[Dictionary], "???")
	hud.rekni("Karel", "Hele, mám pizzu. A takovou malou prosbu…")
	_dopis()


func _hodnoty() -> void:
	hud.nastav({"jmeno": "Patrik", "uroven": 1, "energie": 83, "hlad": 46, "nalada": 92, "stres": 12,
		"den": "Pondělí", "cislo_dne": 1, "hodiny": "19:42", "teplota": 8, "penize": 4850, "reputace": 0, "rychlost": 1})


func _dopis() -> void:
	hud.get_node("Koren/Rozhovor").dopis()


func dlouha_replika() -> void:
	hud.rekni("Karel", DLOUHY)
	_dopis()


func hrac_mluvi() -> void:
	hud.rekni("hrac", "Jasně, pojď dál. Tu pizzu polož na stůl, jen pozor na kabely.")
	_dopis()


func volby_tri() -> void:
	hud.rekni("Karel", "Rezervace píšu do sešitu a ten mi včera někdo polil. Nešlo by to do počítače?")
	hud.volby(["Udělám ti to za 8 000 Kč.", "Dáme to na měsíční paušál.", "Teď nemůžu, promiň."] as Array[String])
	_dopis()


## Skutečné Karlovy volby z logiky hry, i s nápovědami.
func volby_napovedy() -> void:
	var obsah: Dictionary = (load("res://hra/obsah.gd") as GDScript).get_script_constant_map()
	var uvod: Dictionary = obsah["ROZHOVORY"]["karel_prvni"]["uzly"]["uvod"]
	var texty: Array[String] = []
	var napovedy: Array[String] = []
	for v: Dictionary in uvod["volby"]:
		texty.append(v["text"])
		napovedy.append(v["napoveda"])
	hud.rekni("Karel", uvod["vety"][-1][1])
	hud.volby(texty, napovedy)
	_dopis()


func volby_ctyri() -> void:
	hud.rekni("Karel", DLOUHY)
	hud.volby(["Udělám ti to za osm tisíc, půlku chci předem a hotové to bude do konce příštího týdne.",
		"Dáme to na měsíční paušál. Platíš málo, ale já se ti o to starám napořád, i v neděli večer.",
		"Vezmu si podíl v barber shopu a nejnedůvěryhodnějšího zákazníka ti ostříhám osobně.",
		"Teď fakt nemůžu, promiň."] as Array[String])
	_dopis()


func ukol_kroky() -> void:
	hud.skryj_rozhovor()
	hud.ukol("Rezervace pro Karla", [{"text": "Promluv s Karlem", "hotovo": true}, {"text": "Sedni si k počítači", "hotovo": true},
		{"text": "Rozjeď server", "hotovo": false}, {"text": "Dej Karlovi vědět", "hotovo": false}] as Array[Dictionary], "8 000 Kč")


func ukol_dlouhy() -> void:
	hud.skryj_rozhovor()
	hud.ukol("Rezervační systém pro nejvytíženější barber shop v Plzni", [
		{"text": "Domluv se s Karlem, kolik to bude stát a kdo to bude po nocích opravovat", "hotovo": true},
		{"text": "Zařiď, aby se služba po pádu sama zvedla a po restartu serveru naběhla", "hotovo": false},
		{"text": "Nejneobhospodařovávatelnějšímu zákazníkovi vysvětli storno", "hotovo": false},
		{"text": "Vyspi se", "hotovo": false}] as Array[Dictionary], "8 000 Kč, doživotní střih zdarma a jedna pizza měsíčně")


func _zprava(i: int) -> Dictionary:
	return {"id": "zprava%d" % i, "nadpis": "Výpis z účtu číslo %d" % i, "podnadpis": "Banka, před %d dny" % i, "ikona": "mail", "stav": "", "text": "Zůstatek se za tohle období nezměnil.",
		"akce": [{"id": "smazat", "popisek": "Smazat", "jde": true, "duvod": ""}]}


func posta() -> void:
	hud.panel(3, {"titul": "Pošta", "popis": "Dvě nepřečtené zprávy", "prazdno": "Schránka je prázdná.", "polozky": [
		{"id": "karel1", "nadpis": "Ty rezervace", "podnadpis": "Karel, dnes 19:58", "ikona": "karel", "stav": "nove",
			"text": "Čau, posílám fotku sešitu. Je to ta mokrá skvrna uprostřed.\n\nJinak kdyby to šlo do pátku, máš u mě pivo. A pizzu. A kdyby to šlo do čtvrtka, tak dvě piva.\n\nKarel",
			"akce": [{"id": "prijmout", "popisek": "Přijmout zakázku", "jde": true, "duvod": ""}, {"id": "odepsat", "popisek": "Odepsat, že to nestíháš", "jde": true, "duvod": ""},
				{"id": "faktura", "popisek": "Poslat fakturu", "jde": false, "duvod": "Nejdřív musí systém aspoň jeden den běžet."}]},
		{"id": "najem", "nadpis": "Připomínka nájmu", "podnadpis": "Paní Nováková, včera", "ikona": "wallet", "stav": "spatne", "text": "Dobrý den, nájem 9 500 Kč čekám nejpozději v pátek.",
			"akce": [{"id": "zaplatit", "popisek": "Zaplatit 9 500 Kč", "jde": false, "duvod": "Na účtu máš jen 4 850 Kč."}]},
		{"id": "vitej", "nadpis": "Vítej na serveru vps-01", "podnadpis": "Hosting, 1. den", "ikona": "terminal", "stav": "hotovo", "text": "Server běží. Heslo sis zvolil sám, tak si ho pamatuj.", "akce": []}]})


func lide() -> void:
	hud.panel(8, {"titul": "Lidé", "polozky": [
		{"id": "karel", "nadpis": "Karel", "podnadpis": "Barber shop U Karla", "ikona": "karel", "stav": "kamarád", "text": "Zná tě ze střední. Věří, že všechno s kabelem opravíš za odpoledne.\n\nVztah: 40 ze 100",
			"akce": [{"id": "zavolat", "popisek": "Zavolat", "jde": true, "duvod": ""}, {"id": "pozvat", "popisek": "Pozvat na pivo", "jde": false, "duvod": "Je po půlnoci, Karel spí."}]},
		{"id": "novakova", "nadpis": "Paní Nováková", "podnadpis": "Domácí", "ikona": "users", "stav": "čeká na nájem", "text": "Nájem chce v pátek. Vždycky.", "akce": []}]})


func penezenka() -> void:
	hud.panel(7, {"titul": "Peněženka", "popis": "Zůstatek 4 850 Kč", "polozky": [
		{"id": "najem", "nadpis": "Nájem", "podnadpis": "v pátek", "ikona": "wallet", "stav": "−9 500 Kč", "text": "Garsonka v podkroví, 32 metrů, teče sem jen při západním větru.", "akce": []},
		{"id": "vps", "nadpis": "Server vps-01", "podnadpis": "každý měsíc", "ikona": "network", "stav": "−120 Kč", "text": "Nejlevnější stroj v nabídce.", "akce": []}]})


func dlouhy_seznam() -> void:
	var p: Array[Dictionary] = [{"id": "dlouha", "nadpis": "Nejneobhospodařovávatelnější rezervační systém na světě a přilehlém okolí", "podnadpis": "Karel, Libuška a ještě tři další lidé, které vůbec neznáš, dnes 19:58", "ikona": "mail", "stav": "čeká na vyjádření klienta",
		"text": "%s\n\n%s\n\n%s\n\n%s" % [DLOUHY, DLOUHY, DLOUHY, DLOUHY], "akce": [
			{"id": "a", "popisek": "Odepsat Karlovi, že to nejdřív chce rozmyslet, spočítat a pak teprve slíbit termín", "jde": true, "duvod": ""},
			{"id": "b", "popisek": "Přeposlat paní Novákové", "jde": false, "duvod": "Paní Nováková s tím nemá vůbec nic společného a navíc ti ještě neodpustila ten mokrý strop."},
			{"id": "c", "popisek": "Vytisknout", "jde": false, "duvod": "Tiskárnu nemáš."}, {"id": "d", "popisek": "Smazat", "jde": true, "duvod": ""}]}]
	for i in range(1, 24):
		p.append(_zprava(i))
	hud.panel(3, {"titul": "Pošta, která se za poslední tři týdny nikomu nechtěla číst ani třídit", "popis": "Dvacet čtyři zpráv, z toho jedna důležitá. Která to je, na to si musíš přijít sám, předmět zprávy ti s tím určitě nepomůže.", "polozky": p})


func prazdny_panel() -> void:
	hud.panel(6, {"titul": "Batoh", "polozky": [], "prazdno": "Batoh je prázdný. Jen na dně něco šustí."})


func oznameni() -> void:
	hud.oznam("Karel ti poslal 4 000 Kč", "dobre")
	hud.oznam("Server vps-01 neodpovídá", "spatne")
	hud.oznam("Zítra ráno přijde nejnedočkavější zákazník v Plzni, tak si nech dopoledne volné.", "info")
	hud.oznam("Úroveň 2: služby v systemd", "uroven")


func popisek() -> void:
	hud.popisek("Lednice", Vector2(450, 270))


func popisek_kraj() -> void:
	hud.popisek("Dveře na chodbu, za kterými už zase někdo stojí", Vector2(1910, 200))


func _cinnosti() -> Array[Dictionary]:
	return [{"id": "pizza", "nazev": "Dát si studenou pizzu", "minut": 15, "jde": true, "duvod": ""},
		{"id": "varit", "nazev": "Uvařit něco pořádného k večeři", "minut": 95, "jde": false, "duvod": "V lednici je jen hořčice a půlka citronu."},
		{"id": "kafe", "nazev": "Kafe", "minut": 5, "jde": true, "duvod": ""}]


func nabidka() -> void:
	hud.nabidka("Lednice", _cinnosti(), Vector2(450, 420))


func nabidka_kraj() -> void:
	hud.nabidka("Dveře", _cinnosti(), Vector2(1860, 940))


func cinnost() -> void:
	hud.prubeh("Vaříš večeři", 0.42)


## Bublina s názvem tlačítka se musí vejít pod ukazatel činnosti.
func najeti() -> void:
	cinnost()
	var u := InputEventMouseMotion.new()
	u.position = get_viewport().get_screen_transform() * (hud.get_node("Koren/ListaAkci/Akce5") as Control).get_global_rect().get_center()
	u.global_position = u.position
	Input.parse_input_event(u)


func cil_pocitac() -> void:
	hud.skryj_rozhovor()
	hud.cil("pocitac")
	hud.vyzva("Sednout k počítači", Vector2(1205, 560))


func bez_cile() -> void:
	hud.skryj_rozhovor()
	hud.cil("nic")
	hud.vyzva("")


func napoveda() -> void:
	hud.napoveda_ovladani(true)


func spanek() -> void:
	hud.nastav({"hodiny": "2:14"})
	hud.ztmav(1.0, 0.3)
	hud.napis_noci("Venku prší a server zatím drží.")


func budik() -> void:
	hud.nastav({"hodiny": "3:07"})
	hud.budik("vps-01 neodpovídá")


func budik_dlouhy() -> void:
	hud.nastav({"hodiny": "23:58"})
	hud.budik("vps-01 neodpovídá už dvanáct minut a rezervační systém barber shopu U Karla hlásí chybu 502")


func _noc() -> Dictionary:
	return {"day": 3, "slept": "22:00 až 06:00", "requests": 1284300, "outages": 2, "auto": 2, "manual": 2, "lost": 35, "availability": 87.5, "profit": -4, "kinds": [], "events": [
		{"time": "22:31", "title": "Notebook usnul, SSH spojení spadlo", "text": "Nikdo si ničeho nevšiml.", "ok": true, "by": "hra nevisí na tvém přihlášení", "learn": "m2"},
		{"time": "0:12", "title": "Večerní špička", "text": "Do hry se nevešlo 340 hráčů.", "ok": false, "by": "kapacita navíc", "learn": "m3"},
		{"time": "2:46", "title": "Proces hry na vps-01 spadl", "text": "A zůstal ležet, protože ho neměl kdo zvednout. Ráno to pořád čekalo na tebe.", "ok": false, "by": "systemd (Restart=)", "learn": "m2"},
		{"time": "4:20", "title": "Poskytovatel restartoval vps-01", "text": "Služba naběhla se systémem.", "ok": true, "by": "systemd (enable)", "learn": "m2"},
		{"time": "5:02", "title": "vps-02 na 40 minut zmizel ze sítě", "text": "Provoz převzaly ostatní servery, ale hra na něm už nenaběhla. V 5:44 to napravil start systému.", "ok": true, "by": "start systému", "learn": "m3"},
		{"time": "5:31", "title": "Ladicí log rostl celou noc", "text": "Plný disk: vps-01. Postup hráčů se neměl kam uložit. Ráno to pořád čekalo na tebe.", "ok": false, "learn": "boss"}]}


func report() -> void:
	hud.report(_noc())


func report_klid() -> void:
	hud.ztmav(1.0, 0.0)
	hud.report({"day": 128, "slept": "23:58 až 07:58", "requests": 91284300, "outages": 0, "auto": 4, "manual": 0, "lost": 0, "availability": 99.997, "profit": 1240, "events": []})


func krajni_hodnoty() -> void:
	hud.nastav({"energie": 0, "hlad": 100, "nalada": 3, "stres": 77, "hodiny": 2.62, "cislo_dne": 128,
		"den": "Čtvrtek", "teplota": -12, "penize": 12458900, "reputace": 1250, "rychlost": 0})


## Všechno naráz: rozhovor, panel, oznámení, nápověda i činnost se musí vejít vedle sebe.
func vsechno() -> void:
	ukol_kroky()
	volby_ctyri()
	oznameni()
	napoveda()
	cinnost()
	posta()
	hud.vyzva("Promluvit s Karlem o rezervacích")
	hud.popisek("Gauč, na kterém se dá i spát", Vector2(960, 700))


## Bílé pozadí: nejhorší případ pro čitelnost.
func svetle() -> void:
	_pozadi.texture = null
	$Bila.visible = true
	volby_tri()
	oznameni()
	posta()
