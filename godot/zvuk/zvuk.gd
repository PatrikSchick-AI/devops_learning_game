class_name Zvuk
extends Node
## Všechno, co je ve hře slyšet: hudba, prostředí a zvuky dějů. Události se dozvídá ze signálů ostatních částí, ty o zvuku nevědí.
## Sám si čte jen to, co se mění plynule: hodinu a kde hráč stojí.

const ULOZENO := "user://zvuk.json"
const VYCHOZI := {"hudba": 80, "prostredi": 80, "zvuky": 80, "vypnuto": false}
const SBERNICE: Dictionary[String, StringName] = {"hudba": &"Hudba", "prostredi": &"Prostredi", "zvuky": &"Zvuky"}

## Zvuky dějů a jejich hlasitost v dB. Soubory jsou srovnané (smer/zvuk/vyrob.py), tady se jen skládají do směsi.
## Zvuk s číslem na konci souboru má víc podob a střídají se.
const DEJE: Dictionary[StringName, float] = {
	&"krok": -5.0, &"krok_koberec": -7.0, &"krok_karel": -3.0,
	&"zidle_sednout": -7.0, &"zidle_vstat": -8.0, &"gauc_sednout": -8.0, &"gauc_vstat": -9.0, &"postel_lehnout": -8.0, &"postel_vstat": -8.0,
	&"dvere_otevrit": -3.0, &"dvere_zavrit": -2.0, &"klepani": 0.0, &"zvonek": -3.0,
	&"lednice": -3.0, &"jidlo": -8.0, &"vareni": -8.0, &"kafe": -8.0, &"lampicka": 1.0,
	&"klavesa": 0.0, &"psani": -6.0,
	&"krok_splnen": -4.0, &"mise_splnena": -2.0, &"zprava": -4.0, &"posta": -6.0, &"alarm": 5.0,
}
const SMYCKY: Array[StringName] = [&"psani", &"alarm"]
## Upozornění od nejdůležitějšího. Když jich přijde víc naráz, začínají s odstupem a každé zazní jednou:
## stejné, které na svou řadu teprve čeká, platí i za to nové. Řada stejných za sebou by zněla ještě dlouho potom, co se něco stalo.
## Hlídá to _kurz() a _davka() v nastroje/zkouska_zvuku.gd.
const ZNELKY: Array[StringName] = [&"mise_splnena", &"krok_splnen", &"zprava", &"posta"]
## Jak brzy smí zaznít znovu tentýž zvuk (vteřiny).
const ODSTUP := 0.25
const ODSTUP_KLAVES := 0.05
const ODSTUP_ZNELEK := 0.6
## Za jak dlouho po zaklepání Karel zazvoní (vteřiny).
const KAREL_CEKA := 1.6

const SEDANI: Dictionary[StringName, StringName] = {&"pocitac": &"zidle_sednout", &"gauc": &"gauc_sednout", &"postel": &"postel_lehnout"}
const VSTAVANI: Dictionary[StringName, StringName] = {&"pocitac": &"zidle_vstat", &"gauc": &"gauc_vstat", &"postel": &"postel_vstat"}
const CINNOSTI: Dictionary[StringName, Array] = {
	&"pizza": [&"lednice", &"jidlo"], &"jidlo": [&"lednice", &"jidlo"], &"zbytky": [&"lednice", &"jidlo"], &"varit": [&"vareni"], &"kafe": [&"kafe"], &"lampy": [&"lampicka"],
}
const DVERE := Vector3(5.8, 1.2, -2.7)
const OKNO := Vector3(3.62, 1.8, -4.97)
## Koberec z modelu bytu: střed, natočení a půlka rozměrů.
const KOBEREC := Vector3(2.78, 0, -1.72)
const KOBEREC_UHEL := deg_to_rad(3.0)
const KOBEREC_PUL := Vector2(1.5, 1.025)
## Kdy začíná a končí den pro hudbu a město (hodiny).
const DEN := Vector2(6.0, 18.0)

var rezie: Rezie
var hud: Node
var hrac: Postava
var karel: Postava
var ovladani: Ovladani
var pocitac: Pocitac
var most: Most

## Procenta podle klíčů ze SBERNICE a vypnuto.
var nastaveni := VYCHOZI.duplicate()
var hudba := Hudba.new()
var _neulozeno := false
var _podoby: Dictionary[StringName, Array] = {}
var _minule: Dictionary[StringName, int] = {}
var _ticho_do: Dictionary[StringName, float] = {}
var _cas := 0.0
var _znelky: Array[StringName] = []
var _dalsi_znelka := 0.0
var _smycky: Dictionary[StringName, AudioStreamPlayer] = {}
var _prostredi: Dictionary[StringName, AudioStreamPlayer] = {}
var _spi := false
var _budi := false
## Za jak dlouho postava položí ruce na klávesnici, INF nepíše.
var _pise := INF
## Co je ještě slyšet zpoza dveří, dokud Karel čeká, a za jak dlouho.
var _u_dveri: Array[StringName] = []
var _u_dveri_za := 0.0
## Kdy na hodinách hry přijde který kurýr.
var _kuryri: Array[float] = []
var _perina := 0.0
var _drzi_klavesu := false
var _rezim := Rezie.Rezim.BYT


func _ready() -> void:
	_nacti()
	_nastav_sbernice()
	add_child(hudba)
	for jmeno: StringName in [&"dest", &"mesto_den", &"mesto_noc", &"pocitac"]:
		_prostredi[jmeno] = _smycka("prostredi/%s" % jmeno, &"Prostredi")
		_prostredi[jmeno].volume_linear = 0.0
		_prostredi[jmeno].play()
	for jmeno in SMYCKY: _smycky[jmeno] = _smycka("deje/%s" % jmeno, &"Zvuky")
	for jmeno in DEJE: _podoby[jmeno] = _nacti_podoby(jmeno)
	_rezim = rezie.rezim
	_napoj()


func _napoj() -> void:
	hrac.krok.connect(func() -> void: _hraj(&"krok_koberec" if _na_koberci(hrac.global_position) else &"krok", hrac.global_position))
	karel.krok.connect(func() -> void: _hraj(&"krok_karel", karel.global_position))
	hrac.zacal.connect(func(pohyb: StringName) -> void: _pise = 0.6 if pohyb == &"pise" else INF)
	ovladani.seda.connect(func(misto: StringName) -> void: _hraj(SEDANI[misto], hrac.global_position))
	ovladani.vstava.connect(func(misto: StringName) -> void: _hraj(VSTAVANI[misto], hrac.global_position))
	pocitac.napsano.connect(func() -> void:
		if not _drzi_klavesu: _hraj(&"klavesa", hrac.global_position, ODSTUP_KLAVES))
	pocitac.v_kurzu_hotovo.connect(func(druh: String) -> void: _upozorni(&"mise_splnena" if druh == "lekce" else &"krok_splnen"))
	rezie.cinnost.connect(_cinnost)
	rezie.rezim_zmenen.connect(func(novy: Rezie.Rezim) -> void: _rezim = novy)
	rezie.stalo_se.connect(_stalo_se)
	rezie.dvere_se_hnuly.connect(func(oteviraji: bool) -> void: _hraj(&"dvere_otevrit" if oteviraji else &"dvere_zavrit", DVERE))
	rezie.ohlaseno.connect(_ohlaseno)
	rezie.nocni_krok.connect(func(krok: StringName) -> void:
		_spi = krok in [&"usnout", &"znovu_usnout"]
		# Po zazvonění zůstane ticho až do rána, hudba by z nočního výpadku udělala pohodu.
		_budi = krok == &"vzbudit" or _budi and _spi)
	hud.budik_zvoni.connect(_smycka_hraje.bind(&"alarm", true))
	hud.budik_vypnut.connect(_smycka_hraje.bind(&"alarm", false))
	hud.akce_mista.connect(func(id: StringName) -> void:
		if id == &"zvuk": hud.hlasitost(nastaveni))
	hud.hlasitost_zmenena.connect(_zmen)
	hud.hlasitost_zavrena.connect(_uloz)
	most.udalosti.connect(func(udalosti: Array) -> void:
		for u: Dictionary in udalosti:
			if u.type == "step": _upozorni(&"krok_splnen")
			elif u.type in ["mission", "star"]: _upozorni(&"mise_splnena"))


# ---------------------------------------------------------------- děje

func _cinnost(id: StringName) -> void:
	if id == &"otevrit": _u_dveri.clear()
	for jmeno: StringName in CINNOSTI.get(id, []): _hraj(jmeno, hrac.global_position)


## Kurýr zvoní a Karel odchází hned, i když se to hráč dozví až po činnosti nebo ráno. Karlovo klepání na to oznámení čeká.
func _stalo_se(u: Dictionary) -> void:
	if u.typ == &"karel" and u.kde == &"odchazi": _u_dveri.clear()
	# V pravidlech je kurýr obyčejné oznámení, pozná se jen podle textu.
	elif u.typ == &"oznameni" and u.text == Hra.Obsah.NASLEDKY.donaska.text: _kuryri.append(u.cas)


## Kurýr zazvoní, až viditelné hodiny dojdou k jeho příchodu, třeba uprostřed vaření nebo zdřímnutí. V noci ho hráč zaspí.
func _zvoni_kuryr() -> void:
	while _kuryri and rezie.cas >= _kuryri[0]:
		_kuryri.pop_front()
		if not _spi: _hraj(&"zvonek", DVERE)


func _ohlaseno(u: Dictionary) -> void:
	match u.typ:
		&"zprava": _upozorni(&"zprava")
		&"posta": _upozorni(&"posta")
		&"zakazka": _upozorni(&"mise_splnena" if u.povedlo_se else &"posta")
		&"uroven", &"krok": _upozorni(&"krok_splnen")
		# Karel nejdřív zaklepe, a když mu nikdo neotevře, zazvoní. Kdo přišel a odešel v noci, po ránu už neklepe.
		&"karel":
			_u_dveri.assign([&"klepani", &"zvonek"] if u.kde == &"klepe" else [])
			_u_dveri_za = 0.0


func _upozorni(jmeno: StringName) -> void:
	if jmeno in _znelky: return
	_znelky.append(jmeno)
	_znelky.sort_custom(func(a: StringName, b: StringName) -> bool: return ZNELKY.find(a) < ZNELKY.find(b))


func _na_koberci(bod: Vector3) -> bool:
	var od := (bod - KOBEREC).rotated(Vector3.UP, -KOBEREC_UHEL)
	return absf(od.x) < KOBEREC_PUL.x and absf(od.z) < KOBEREC_PUL.y


## Zahraje zvuk jednou. S bodem ve světě zazní víc z té strany obrazu, kde ten bod je, ale nikdy slaběji.
func _hraj(jmeno: StringName, kde := Vector3.INF, odstup := ODSTUP) -> void:
	if _cas < _ticho_do.get(jmeno, 0.0): return
	_ticho_do[jmeno] = _cas + odstup
	var podob := _podoby[jmeno].size()
	if podob == 0: return  # soubory hry nejsou celé, bez zvuku jde hrát dál
	var ktera := randi() % podob
	if podob > 1 and ktera == _minule.get(jmeno, -1): ktera = (ktera + 1) % podob
	_minule[jmeno] = ktera
	var p: Node
	if kde.is_finite():
		var v := AudioStreamPlayer3D.new()
		v.attenuation_model = AudioStreamPlayer3D.ATTENUATION_DISABLED
		v.attenuation_filter_cutoff_hz = 20500.0
		v.panning_strength = 0.4
		v.position = kde
		p = v
	else: p = AudioStreamPlayer.new()
	p.stream = _podoby[jmeno][ktera]
	p.bus = &"Zvuky"
	p.volume_db = DEJE[jmeno]
	p.finished.connect(p.queue_free)
	add_child(p)
	p.play()


func _smycka_hraje(jmeno: StringName, ano: bool) -> void:
	var p := _smycky[jmeno]
	if p.playing == ano: return
	p.volume_db = DEJE[jmeno]
	if ano: p.play()
	else: p.stop()


# ---------------------------------------------------------------- hudba a prostředí

func _process(delta: float) -> void:
	_cas += delta
	# V noci znělky počkají: hráč spí a dozví se to až ráno.
	if _znelky and _cas >= _dalsi_znelka and _rezim != Rezie.Rezim.NOC:
		_dalsi_znelka = _cas + ODSTUP_ZNELEK
		_hraj(_znelky.pop_front())
	_zvoni_kuryr()
	_u_dveri_za -= delta
	if _u_dveri and _u_dveri_za <= 0.0:
		_u_dveri_za = KAREL_CEKA
		_hraj(_u_dveri.pop_front(), DVERE)
	var u_pocitace := _rezim == Rezie.Rezim.POCITAC
	# U terminálu jsou slyšet hráčovy skutečné úhozy, jinak píše postava sama.
	_pise -= delta
	_smycka_hraje(&"psani", _pise <= 0.0 and not u_pocitace)

	var hodina := fmod(rezie.cas, Hra.DEN) / 60.0
	var den := hodina >= DEN.x and hodina < DEN.y
	hudba.nalada = &"den" if den else &"noc"
	hudba.ticho = _spi or _budi
	hudba.sila = db_to_linear(-15.0 if _rezim == Rezie.Rezim.ROZHOVOR else -12.0 if u_pocitace else -5.0)

	# Déšť je nejsilnější u skla, počítač přímo u monitoru.
	var u_okna := 1.0 - clampf(hrac.global_position.distance_to(Vector3(OKNO.x, 0, OKNO.z)) / 3.5, 0.0, 1.0)
	_ladi(&"dest", -6.0 + 4.0 * u_okna, delta)
	_ladi(&"mesto_den", -11.0 if den else -60.0, delta)
	_ladi(&"mesto_noc", -60.0 if den else -11.0, delta)
	_ladi(&"pocitac", -11.0 if u_pocitace else -19.0, delta)
	_pod_perinou(move_toward(_perina, 1.0 if _spi else 0.0, delta / 2.0))


## Ve spánku je prostředí tlumené jako přes peřinu, 1 je úplně.
func _pod_perinou(kolik: float) -> void:
	if kolik == _perina: return
	_perina = kolik
	var sbernice := AudioServer.get_bus_index(&"Prostredi")
	AudioServer.set_bus_effect_enabled(sbernice, 0, _perina > 0.0)
	(AudioServer.get_bus_effect(sbernice, 0) as AudioEffectLowPassFilter).cutoff_hz = 20000.0 * pow(0.035, _perina)


func _ladi(jmeno: StringName, db: float, delta: float) -> void:
	Hudba.zesil(_prostredi[jmeno], move_toward(_prostredi[jmeno].volume_linear, db_to_linear(db), delta * 0.3))


# ---------------------------------------------------------------- hlasitost

func _zmen(nove: Dictionary) -> void:
	var zvuky_jinak: bool = nove.zvuky != nastaveni.zvuky
	nastaveni = nove
	_neulozeno = true
	_nastav_sbernice()
	# Zvuky zrovna mlčet můžou, tak se nová hlasitost předvede. Jde přes frontu, aby nepřehlušila skutečnou zprávu.
	if zvuky_jinak: _upozorni(&"zprava")


func _nastav_sbernice() -> void:
	# Druhá mocnina: ucho pak slyší posuvník jako rovnoměrný.
	for klic in SBERNICE: AudioServer.set_bus_volume_linear(AudioServer.get_bus_index(SBERNICE[klic]), pow(nastaveni[klic] / 100.0, 2.0))
	AudioServer.set_bus_mute(0, nastaveni.vypnuto)


## Držená klávesa v terminálu píše dál, ale cvakla jen jednou.
func _input(e: InputEvent) -> void:
	if e is InputEventKey: _drzi_klavesu = e.is_echo()


func _unhandled_key_input(e: InputEvent) -> void:
	var k := e as InputEventKey
	if not k.pressed or k.echo or k.physical_keycode != KEY_M or k.ctrl_pressed or k.alt_pressed or k.meta_pressed: return
	nastaveni.vypnuto = not nastaveni.vypnuto
	_nastav_sbernice()
	_uloz()
	if hud.upravuje_hlasitost(): hud.hlasitost(nastaveni)
	else: hud.oznam("Zvuk je vypnutý, klávesa M ho zase zapne." if nastaveni.vypnuto else "Zvuk je zapnutý.", "info")
	get_viewport().set_input_as_handled()


func _uloz() -> void:
	var chyba := Soubor.zapis(ULOZENO, JSON.stringify(nastaveni))
	_neulozeno = chyba != OK
	if chyba != OK: hud.oznam("Nastavení zvuku se nepodařilo uložit (%s)." % error_string(chyba), "spatne")


## Hráč zavřel hru, aniž by zavřel okno hlasitostí. Rozhraní už být nemusí, takže se případná chyba neohlásí.
func _exit_tree() -> void:
	if _neulozeno: Soubor.zapis(ULOZENO, JSON.stringify(nastaveni))


## Chybějící nebo poškozený soubor znamená výchozí hlasitosti, poškozená hodnota jen tu jednu.
func _nacti() -> void:
	if not FileAccess.file_exists(ULOZENO): return
	var ulozene: Variant = JSON.parse_string(FileAccess.get_file_as_string(ULOZENO))
	if ulozene is not Dictionary: return
	for klic: String in SBERNICE:
		var v: Variant = ulozene.get(klic)
		if v is float and is_finite(v): nastaveni[klic] = int(clampf(v, 0.0, 100.0))
	if ulozene.get("vypnuto") is bool: nastaveni.vypnuto = ulozene.vypnuto


# ---------------------------------------------------------------- soubory

func _nacti_podoby(jmeno: StringName) -> Array:
	var zaklad := "res://zvuk/deje/%s" % jmeno
	if ResourceLoader.exists(zaklad + ".ogg"): return [load(zaklad + ".ogg")]
	var ven := []
	while ResourceLoader.exists("%s_%d.ogg" % [zaklad, ven.size() + 1]): ven.append(load("%s_%d.ogg" % [zaklad, ven.size() + 1]))
	return ven


func _smycka(soubor: String, sbernice: StringName) -> AudioStreamPlayer:
	var p := AudioStreamPlayer.new()
	var zvuk := load("res://zvuk/%s.ogg" % soubor) as AudioStreamOggVorbis
	if zvuk: zvuk.loop = true
	p.stream = zvuk
	p.bus = sbernice
	add_child(p)
	return p
