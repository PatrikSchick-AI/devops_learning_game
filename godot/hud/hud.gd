extends CanvasLayer
## Herní rozhraní. Hlavní scéna volá metody níže a poslouchá signály. Klávesy 1–8, E, mezerník, H, F1,
## Esc, šipky a Enter obsluhuje HUD sám; co nepoužije, propadne dál.

## Tlačítko spodní lišty. Hra na něj odpoví třeba voláním panel(cislo, data).
signal akce(cislo: int)
## Stisknutá výzva E, ať už zve k rozhovoru, nebo k věci.
signal promluvit
signal rychlost_zmenena(krok: int)
## Hráč dočetl repliku a chce další.
signal dal
signal zvoleno(index: int)
signal panel_zavren(id: int)
signal akce_mista(id: Variant)
## Klik vedle otevřené nabídky ji zavřel a pokračuje do bytu.
signal klik_vedle
signal report_zavren
signal budik_zvoni
signal budik_vypnut
## Hlasitosti v procentech a vypnuto, jak je hráč právě nastavil.
signal hlasitost_zmenena(nastaveni: Dictionary)
signal hlasitost_zavrena

const Styl := preload("res://hud/styl.gd")
const KartaPostavy := preload("res://hud/karta_postavy.gd")
const HorniLista := preload("res://hud/horni_lista.gd")
const Ekonomika := preload("res://hud/ekonomika.gd")
const Ukol := preload("res://hud/ukol.gd")
const ListaAkci := preload("res://hud/lista_akci.gd")
const Rozhovor := preload("res://hud/rozhovor.gd")
const Znacky := preload("res://hud/znacky.gd")
const Oznameni := preload("res://hud/oznameni.gd")
const Napoveda := preload("res://hud/napoveda.gd")
const Prubeh := preload("res://hud/prubeh.gd")
const Popisek := preload("res://hud/popisek.gd")
const Panel_ := preload("res://hud/panel.gd")
const Nabidka := preload("res://hud/nabidka.gd")
const Tma := preload("res://hud/tma.gd")
const Report := preload("res://hud/report.gd")
const Budik := preload("res://hud/budik.gd")
const Hlasitost := preload("res://hud/hlasitost.gd")

## Klávesy, které patří hlavní scéně i ve chvíli, kdy HUD zakrývá celý obraz.
const SYSTEMOVE: Array[Key] = [KEY_ESCAPE, KEY_F11]
const OKRAJ := 12.0
const DOZVUK_MS := 700

@onready var _koren: Control = $Koren
@onready var _karta: KartaPostavy = $Koren/KartaPostavy
@onready var _lista: HorniLista = $Koren/HorniLista
@onready var _ekonomika: Ekonomika = $Koren/Ekonomika
@onready var _ukol: Ukol = $Koren/Ukol
@onready var _akce: ListaAkci = $Koren/ListaAkci
@onready var _rozhovor: Rozhovor = $Koren/Rozhovor
@onready var _znacky: Znacky = $Koren/Znacky
@onready var _oznameni: Oznameni = $Koren/Oznameni
@onready var _napoveda: Napoveda = $Koren/Napoveda
@onready var _prubeh: Prubeh = $Koren/Prubeh
@onready var _popisek: Popisek = $Koren/Popisek
@onready var _panel: Panel_ = $Koren/Panel
@onready var _nabidka: Nabidka = $Koren/Nabidka
@onready var _tma: Tma = $Koren/Tma
@onready var _report: Report = $Koren/Report
@onready var _budik: Budik = $Koren/Budik
@onready var _hlasitost: Hlasitost = $Koren/Hlasitost

## Rychlost, na kterou se vrátí mezerník po pauze.
var _pred_pauzou: int = 1
var _misto_popisku := Vector2.ZERO
var _rozhovor_skoncil := -10000
## Pauza má smysl jen tehdy, když čas běží sám. V rozhovoru, při činnosti a v noci ho vede hra.
var smi_pauzu := true


func _ready() -> void:
	_znacky.mimo_karty = _mimo_karty
	_znacky.mimo_ukol = func(r: Rect2) -> Vector2: return _mimo(r, [_ukol.get_global_rect() if _ukol.visible else Rect2()])
	# Kolečko nad oknem nebo přes tmu nesmí přibližovat kameru.
	for okno: Control in [_panel, _nabidka, _tma, _report, _budik, _hlasitost]:
		okno.mouse_force_pass_scroll_events = false
	_lista.zvolena_rychlost.connect(_zmen_rychlost)
	_akce.vybrano.connect(_zvol_akci)
	_znacky.stisknuta_vyzva.connect(func() -> void: promluvit.emit())
	_rozhovor.dal.connect(func() -> void: dal.emit())
	_rozhovor.zvoleno.connect(func(i: int) -> void: zvoleno.emit(i))
	_panel.zavreno.connect(zavri_panel)
	_nabidka.vybrano.connect(func(id: Variant) -> void: akce_mista.emit(id))
	_report.zavreno.connect(func() -> void: report_zavren.emit())
	_budik.vypnut.connect(func() -> void: budik_vypnut.emit())
	_hlasitost.zmeneno.connect(func(nastaveni: Dictionary) -> void: hlasitost_zmenena.emit(nastaveni))
	_hlasitost.zavreno.connect(func() -> void: hlasitost_zavrena.emit())


## Stačí poslat jen klíče, které se změnily.
func nastav(stav: Dictionary) -> void:
	_karta.nastav(stav)
	_lista.nastav(stav)
	_ekonomika.nastav(stav)
	_tma.cas = _lista.cas
	_budik.cas = _lista.cas
	if _lista.rychlost > 0:
		_pred_pauzou = _lista.rychlost


## Body na obrazovce. Bez místa počítače se vykřičník nad ním neukáže.
func znacky(hrac: Vector2, karel: Vector2, viditelne: bool, pocitac: Vector2 = Vector2.INF) -> void:
	_znacky.nastav(hrac, karel, viditelne, pocitac)


## Nad kým je vykřičník: "karel", "pocitac" nebo "nic".
func cil(nad: String) -> void:
	_znacky.cil = nad


## Text výzvy E, prázdný ji schová. Bez místa stojí u Karla.
func vyzva(text: String, kde: Vector2 = Vector2.INF) -> void:
	_znacky.nastav_vyzvu(text, kde)


## Hráč se pozná podle svého jména nebo slova "hrac" a dostane vlastní portrét.
func rekni(kdo: String, text: String) -> void:
	var hrac := kdo == "hrac" or kdo == _karta.jmeno
	_rozhovor.rekni(_karta.jmeno if hrac else kdo, "patrik" if hrac else kdo, text, Styl.MATA if hrac else Styl.ZLUTA)
	_uhni_ukolem()


## Odpovědi pod poslední replikou, volitelně s krátkou nápovědou u každé. Klávesy 1 až 4 teď patří jim.
func volby(moznosti: Array[String], napovedy: Array[String] = []) -> void:
	# Otevřený panel by si klávesy nechal a jednička by místo odpovědi otevřela počítač.
	zavri_panel()
	_nabidka.zavri()
	visible = true
	_rozhovor.volby(moznosti, napovedy)
	_uhni_ukolem()


func skryj_rozhovor() -> void:
	if _rozhovor.otevreno:
		_rozhovor_skoncil = Time.get_ticks_msec()
	_rozhovor.skryj()
	_uhni_ukolem()


## Krok úkolu je {text, hotovo}. Prázdný titul kartu schová.
func ukol(titul: String, kroky: Array[Dictionary], odmena: String) -> void:
	_ukol.nastav(titul, kroky, odmena)
	_uhni_ukolem()


## Počet na červeném odznaku tlačítka (0 ho schová).
func nastav_odznak(cislo: int, pocet: int) -> void:
	_akce.nastav_odznak(cislo, pocet)


## Okno tlačítka 2 až 8; stejné id jen vymění data. Tvar dat popisuje hra/panely.gd.
func panel(id: int, data: Dictionary) -> void:
	if _panel.cislo != id:
		zavri_panel()
	_nabidka.zavri()
	visible = true
	var tlacitko: Array = ListaAkci.AKCE[id - 1]
	_panel.otevri(id, {"titul": tlacitko[0]}.merged(data, true), tlacitko[1], Color(tlacitko[2] as String))
	_akce.zvyrazni(id)


func zavri_panel() -> void:
	_hlasitost.zavri()
	var id := _panel.cislo
	if id == 0:
		return
	_panel.zavri()
	_akce.zvyrazni(0)
	panel_zavren.emit(id)


## Druh: dobre, spatne, info nebo uroven.
func oznam(text: String, druh: String) -> void:
	_oznameni.pridej(text, druh)


func popisek(text: String, kde: Vector2) -> void:
	_misto_popisku = kde
	_popisek.ukaz(text)
	_umisti_popisek()


## Možnost je {id, nazev, minut, jde, duvod}, jak ji vrací Hra.mozne_akce(). Prázdné pole nabídku zavře.
func nabidka(misto: String, moznosti: Array[Dictionary], kde: Vector2) -> void:
	if moznosti.is_empty():
		_nabidka.zavri()
		return
	_hlasitost.zavri()
	visible = true
	_nabidka.otevri(misto, moznosti)
	_nabidka.position = _mimo_karty(Rect2(kde + Vector2(22, -_nabidka.size.y * 0.5), _nabidka.size))


## Vidí hráč právě teď tuhle možnost?
func nabizi(id: Variant) -> bool:
	return visible and _nabidka.nabizi(id)


## Podíl 0 až 1, záporný ukazatel schová.
func prubeh(co: String, podil: float) -> void:
	_prubeh.nastav(co, podil)


func ztmav(sila: float, doba: float) -> void:
	visible = visible or sila > 0.0
	_tma.ztmav(sila, doba)


func napis_noci(text: String) -> void:
	_tma.napis(text)


func report(data: Dictionary) -> void:
	visible = true
	_nabidka.zavri()
	_tma.text_viditelny = false
	_report.otevri(data)


func budik(text: String) -> void:
	visible = true
	_nabidka.zavri()
	_budik.zazvon(text)
	budik_zvoni.emit()


## Okno hlasitostí. Otevřenému jen vymění hodnoty.
func hlasitost(nastaveni: Dictionary) -> void:
	if not _hlasitost.otevreno: zavri_panel()
	_nabidka.zavri()
	visible = true
	_hlasitost.otevri(nastaveni)


func upravuje_hlasitost() -> bool:
	return visible and _hlasitost.otevreno


func napoveda_ovladani(viditelne: bool) -> void:
	_napoveda.ukaz(viditelne, true)


## Klávesy teď patří rozhraní, postava na šipky a písmena reagovat nemá.
func bere_klavesy() -> bool:
	return visible and (_panel.cislo > 0 or _nabidka.otevreno or _hlasitost.otevreno or _rozhovor.ma_volby() or _zakryto())


func _zakryto() -> bool:
	return _budik.zvoni or _report.otevreno or _tma.zakryva()


func _zmen_rychlost(krok: int) -> void:
	if krok == _lista.rychlost:
		return
	if krok > 0:
		_pred_pauzou = krok
	_lista.nastav_rychlost(krok)
	rychlost_zmenena.emit(krok)


## Zrychlený čas vrátí na normální, pauzu nechá být.
func zpomal() -> void:
	if _lista.rychlost > 1: _zmen_rychlost(1)


## Tlačítko otevřeného panelu ho zavře, jiné ho vymění.
func _zvol_akci(cislo: int) -> void:
	var otevreny := _panel.cislo
	zavri_panel()
	if cislo != otevreny:
		akce.emit(cislo)


## Dlouhý rozhovor může dorůst až ke kartě úkolu; ta mu na tu chvíli ustoupí.
func _uhni_ukolem() -> void:
	var prekazi := _rozhovor.otevreno and _rozhovor.position.y < _ukol.get_rect().end.y + OKRAJ
	_ukol.modulate.a = 0.0 if prekazi else 1.0
	_ukol.mouse_filter = Control.MOUSE_FILTER_IGNORE if prekazi else Control.MOUSE_FILTER_STOP


func _umisti_popisek() -> void:
	# Nad kartou nebo tlačítkem už kurzor neukazuje na věc v bytě.
	_popisek.visible = _popisek.text != "" and not _nabidka.otevreno and get_viewport().gui_get_hovered_control() == null
	if _popisek.visible:
		_popisek.position = _mimo_karty(Rect2(_misto_popisku - Vector2(_popisek.size.x * 0.5, _popisek.size.y + 16.0), _popisek.size), [_znacky.plocha_vyzvy()])


func _process(_delta: float) -> void:
	_umisti_popisek()
	# Oznámení pod tmou nebo reportem by zmizelo dřív, než ho hráč uvidí.
	_oznameni.set_process(not _zakryto())


func _mimo_karty(r: Rect2, dalsi: Array[Rect2] = []) -> Vector2:
	var karty: Array[Rect2] = [_oznameni.plocha(), _ekonomika.plocha()]
	karty.append_array(dalsi)
	for k: Control in [_karta, _lista, _ukol, _akce, _rozhovor, _napoveda, _prubeh, _panel, _hlasitost]:
		if k.visible and k.modulate.a > 0.0:
			karty.append(k.get_global_rect())
	return _mimo(r, karty)


## Nejbližší místo na obrazovce, kde obdélník nezakryje žádnou z karet.
func _mimo(r: Rect2, karty: Array[Rect2]) -> Vector2:
	var od := Vector2.ONE * OKRAJ
	var do := _koren.size - r.size - od
	r.position = r.position.clamp(od, do).round()
	var volno := func(kde: Vector2) -> bool:
		return not karty.any(func(k: Rect2) -> bool: return k.intersects(Rect2(kde, r.size)))
	if volno.call(r.position):
		return r.position
	var xs: Array[float] = [r.position.x]
	var ys: Array[float] = [r.position.y]
	for k in karty:
		xs.append_array([k.position.x - r.size.x - OKRAJ, k.end.x + OKRAJ])
		ys.append_array([k.position.y - r.size.y - OKRAJ, k.end.y + OKRAJ])
	var nejlepsi := r.position
	var vzdalenost := INF
	for x in xs:
		for y in ys:
			var kde := Vector2(x, y)
			var d := kde.distance_squared_to(r.position)
			if d < vzdalenost and kde == kde.clamp(od, do) and volno.call(kde):
				nejlepsi = kde
				vzdalenost = d
	return nejlepsi


func _input(udalost: InputEvent) -> void:
	var tl := udalost as InputEventMouseButton
	if tl == null or not tl.pressed or not visible:
		return
	# Klik vedle nabídku zavře, ale sám propadne dál, takže může rovnou vybrat jinou věc.
	if _nabidka.otevreno and not _nabidka.get_global_rect().has_point(tl.position):
		_nabidka.zavri()
		klik_vedle.emit()
	if tl.button_index == MOUSE_BUTTON_LEFT and get_viewport().gui_get_hovered_control() == null:
		_napoveda.krok()


func _unhandled_key_input(udalost: InputEvent) -> void:
	var k := udalost as InputEventKey
	if k == null or not k.pressed or k.ctrl_pressed or k.alt_pressed or k.meta_pressed:
		return
	# Fyzické kódy: na české klávesnici dává číselná řada bez Shiftu písmena s háčky.
	var kod := k.physical_keycode
	# Držená šipka listuje a mění hlasitost, ostatní klávesy platí jen jednou za stisk.
	if k.echo and kod not in [KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT]:
		return
	if _obsluz(kod):
		get_viewport().set_input_as_handled()


func _cislo(kod: Key) -> int:
	if kod >= KEY_1 and kod <= KEY_8:
		return kod - KEY_1 + 1
	if kod >= KEY_KP_1 and kod <= KEY_KP_8:
		return kod - KEY_KP_1 + 1
	return 0


## Klávesu dostane jen nejvyšší otevřená vrstva. Vrací, jestli ji HUD použil.
func _obsluz(kod: Key) -> bool:
	var cislo := _cislo(kod)
	# Otázka při zavírání okna může přijít i v noci, proto je nade vším.
	if _nabidka.otevreno and _nabidka.klavesa(kod, cislo):
		return true
	if _budik.zvoni:
		if kod in [KEY_E, KEY_ENTER, KEY_KP_ENTER, KEY_SPACE]:
			_budik.vezmi()
		return kod not in SYSTEMOVE
	if _report.otevreno:
		_report.klavesa(kod)
		return kod != KEY_F11
	if _tma.zakryva():
		return kod not in SYSTEMOVE
	if _hlasitost.otevreno:
		return _hlasitost.klavesa(kod) or kod != KEY_F11
	if _panel.cislo > 0:
		if kod == KEY_ESCAPE:
			zavri_panel()
			return true
		if _panel.klavesa(kod):
			return true
	elif _rozhovor.ma_volby() and _rozhovor.klavesa(kod, cislo):
		return true
	if cislo > 0:
		_akce.blikni(cislo)
		_zvol_akci(cislo)
	elif kod == KEY_E and _znacky.ma_vyzvu():
		promluvit.emit()
	elif kod == KEY_SPACE and _rozhovor.otevreno:
		_rozhovor.pokracuj()
	elif kod == KEY_SPACE and (not smi_pauzu or Time.get_ticks_msec() - _rozhovor_skoncil < DOZVUK_MS):
		pass  # hráč ještě odklepává věty, pauzu tím nechtěl
	elif kod == KEY_SPACE:
		_zmen_rychlost(0 if _lista.rychlost > 0 else _pred_pauzou)
	elif kod == KEY_H:
		visible = not visible
	elif kod == KEY_F1:
		_napoveda.ukaz(not _napoveda.otevreno, false)
	elif kod == KEY_ESCAPE and _napoveda.otevreno:
		_napoveda.ukaz(false, false)
	else:
		if kod in [KEY_W, KEY_A, KEY_S, KEY_D, KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT]:
			_napoveda.krok()
		return false
	return true
