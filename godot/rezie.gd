class_name Rezie
extends Node
## Vede hru: co hráč v bytě udělá, předá pravidlům (Hra) a jejich odpověď přehraje postavami, kamerou a rozhraním.
## Pravidla o scéně nevědí a scéna si nic nepočítá sama.

## Stalo se něco, co už je uložené i na serverech, tak ať to byt nedožene až za pár vteřin.
signal uloz_hned
## Hráč se právě teď dozvěděl o události z pravidel. Co přišlo při činnosti nebo v noci, přijde až po ní a `hned` je false.
signal ohlaseno(u: Dictionary, hned: bool)
## Karel už u dveří není. Přijde hned, i když se o tom hráč dozví až po činnosti nebo ráno.
signal karel_odesel
## Hráč začal něco dělat, id je z Obsah.AKCE.
signal cinnost(id: StringName)
signal rezim_zmenen(novy: Rezim)
signal dvere_se_hnuly(oteviraji: bool)
## Hráč usnul, vzbudil ho telefon, nebo vstal. Jména kroků jsou z Hra.spat().
signal nocni_krok(krok: StringName)

## Co se zrovna děje. Čas běží a postava poslouchá jen v bytě.
enum Rezim {BYT, CINNOST, ROZHOVOR, POCITAC, NOC}

const Panely := preload("res://hra/panely.gd")
const MINUT_ZA_SEKUNDU := 1.0
const RYCHLOSTI: Array[int] = [0, 1, 4, 12]
const NAZVY: Dictionary[StringName, String] = {&"pocitac": "Počítač", &"postel": "Postel", &"lednice": "Lednice", &"sporak": "Vaření",
	&"dvere": "Dveře", &"gauc": "Gauč", &"okno": "Okno", &"lampicka": "Lampička", &"karel": "Karel"}
## Tmu v noci hráč vidí jen jako náladu, ne jako vypnutou obrazovku.
const NOCNI_TMA := 0.93
## Pohled zblízka na monitor: odkud a kam se dívá kamera.
const U_MONITORU := Vector3(3.72, 1.22, -3.42)
const MONITOR := Vector3(3.98, 1.08, -4.44)
const KAREL_VE_DVERICH := Vector3(5.15, 0, -2.32)
const KAREL_UHEL := deg_to_rad(116.0 - 180.0)
## Chodba není v mřížce pohybu, Karel tudy chodí po pevné cestě: práh a kus za rohem, kde už není vidět.
const USTUP := Vector3(4.2, 0, -2.2)
const PRAH := Vector3(6.28, 0, -3.07)
const ZA_ROHEM := Vector3(7.05, 0, -2.06)

var hra: Hra
var most: Most
var hud: Node
var kamera: Kamera
var byt: Byt
var hrac: Postava
var karel: Postava
var ovladani: Ovladani
var pocitac: Pocitac

var rezim := Rezim.BYT:
	set(novy):
		rezim = novy
		_povol()
		rezim_zmenen.emit(novy)
var rychlost := 1
## Čas, který je vidět: při činnosti a v noci dobíhá za pravidly, ta počítají naráz.
var cas := 0.0

var _volby: Array[Dictionary] = []
var _odlozene: Array[Dictionary] = []
var _odloz := false
var _pise_do := 0.0
var _dvere := 0.0
var _pohyb_cinnosti := &""
var _spat_po_prichodu := false
## Kam postava došla, když měl hráč otevřenou pauzu nebo okno. Nabídka místa počká, až je zavře.
var _ceka_misto := &""
var _karel_odchazi := false


func zacni() -> void:
	cas = hra.cas
	hra.zmena.connect(_zmena)
	hra.udalost.connect(_udalost)
	most.udalosti.connect(func(seznam: Array) -> void:
		# Noc si režie řídí sama, zbytek je učení, které bere čas a dává zkušenosti.
		var bez_noci := seznam.filter(func(u: Dictionary) -> bool: return u.type != "night")
		_nauc(bez_noci))
	# Co hráč dohrál těsně před pádem hry, to servery vědí, ale byt ne.
	most.navazano.connect(func(stav: Dictionary) -> void:
		_nauc(stav.hotove.filter(func(mise: String) -> bool: return mise not in hra.mise).map(func(mise: String) -> Dictionary: return {"type": "mission", "title": mise})))
	ovladani.dosel.connect(_dosel)
	ovladani.najeto.connect(func(_misto: StringName, text: String, kde: Vector2) -> void: hud.popisek(text, kde))
	ovladani.vybrano.connect(func(_misto: StringName) -> void: hud.nabidka("", [] as Array[Dictionary], Vector2.ZERO))
	hud.akce.connect(_tlacitko)
	hud.promluvit.connect(_vyzva)
	hud.dal.connect(func() -> void: _veta(hra.rozhovor()))
	hud.zvoleno.connect(func(i: int) -> void: _veta(hra.rozhovor(_volby[i].id)))
	hud.rychlost_zmenena.connect(func(krok: int) -> void: rychlost = krok)
	hud.akce_mista.connect(_proved)
	hud.klik_vedle.connect(_povol)
	pocitac.zavreno.connect(_od_pocitace)
	pocitac.chce_spat.connect(func() -> void: ovladani.jdi_k(&"postel"); _spat_po_prichodu = true)
	pocitac.napsano.connect(func() -> void: _pise_do = 0.9)
	hrac.dohrano.connect(func(pohyb: StringName) -> void:
		if pohyb == _pohyb_cinnosti: hrac.hraj(pohyb)
		elif pohyb == &"bere" and rezim == Rezim.BYT: hrac.hraj(&"stoji"))
	_postav_karla()
	_zmena()
	if not hra.hovor.is_empty(): _zacni_rozhovor()


func _process(delta: float) -> void:
	if not hra: return
	var v_byte := rezim == Rezim.BYT
	var hud_drzi: bool = hud.bere_klavesy()
	_povol()
	hud.smi_pauzu = v_byte
	if _ceka_misto and not hud_drzi:
		var misto := _ceka_misto
		_ceka_misto = &""
		if ovladani.kde == misto: _dosel(misto)
		v_byte = rezim == Rezim.BYT  # na místě mohla rovnou začít činnost
	# Kdo si cestu do postele rozmyslel, toho postel příště zase nejdřív ohlásí nabídkou.
	if _spat_po_prichodu and _ceka_misto != &"postel" and not ovladani.jde_k(&"postel"): _spat_po_prichodu = false
	if v_byte:
		if not hud_drzi: hra.tik(delta * MINUT_ZA_SEKUNDU * RYCHLOSTI[rychlost])
		cas = hra.cas
		if hra.usina: _spat()
	elif rezim == Rezim.POCITAC:
		cas = hra.cas
		if _pise_do > 0.0:
			_pise_do -= delta
			if _pise_do <= 0.0: hrac.hraj(&"sedi")
			else: _hraj_jednou(&"pise")
	most.cas = {"den": int(cas / Hra.DEN) + 1, "minuty": int(fmod(cas, Hra.DEN))}
	_znacky()
	_pohledy()


## Odměna se uloží hned, servery už mají hotovo zapsané.
func _nauc(udalosti: Array) -> void:
	if udalosti.is_empty(): return
	hra.prijmi_udalosti(udalosti)
	uloz_hned.emit()


func _povol() -> void:
	if ovladani: ovladani.povoleno = rezim == Rezim.BYT and not hud.bere_klavesy()


# ---------------------------------------------------------------- rozhraní

func _zmena() -> void:
	if rezim == Rezim.NOC or rezim == Rezim.CINNOST: return
	hud.nastav(hra.stav())
	pocitac.nastav_hodiny(hra.hodiny())
	var u := hra.ukol()
	if u.stav == "aktivni": hud.ukol(u.nazev, u.kroky, u.odmena)
	else: hud.ukol("", [] as Array[Dictionary], "")
	for kanal: int in [2, 3]: hud.nastav_odznak(kanal, hra.neprectene(kanal))


func _udalost(u: Dictionary) -> void:
	if u.typ == &"karel" and u.kde == &"odchazi": karel_odesel.emit()
	if _odloz: _odlozene.append(u)
	else: _ohlas(u)


func _ohlas(u: Dictionary, hned := true) -> void:
	ohlaseno.emit(u, hned)
	match u.typ:
		&"zprava": hud.oznam("%s: %s" % [u.od, u.text], "info")
		&"posta": hud.oznam("Nová zpráva od %s: %s" % [u.od, u.text], "info")
		&"penize": hud.oznam("%s: %s%s" % [u.text, "+" if u.castka > 0 else "", Panely.koruny(u.castka)], "dobre" if u.castka > 0 else "info")
		&"uroven": hud.oznam(u.text, "uroven")
		&"zakazka": hud.oznam(u.text, "dobre" if u.povedlo_se else "spatne")
		&"karel":
			if u.kde == &"klepe":
				hud.oznam(u.text, "info")
				# Při zrychleném čase by to vzdal dřív, než k němu hráč dojde.
				hud.zpomal()
			elif karel.visible: _karel_odejde()
		&"oznameni": hud.oznam(u.text, "info")


func _dohlas() -> void:
	_odloz = false
	var fronta := _odlozene
	_odlozene = []
	for u in fronta: _ohlas(u, false)
	_zmena()


func _tlacitko(cislo: int) -> void:
	if rezim != Rezim.BYT: return
	if cislo == 1: return ovladani.jdi_k(&"pocitac")
	var data: Dictionary = await _dovednosti() if cislo == 5 else hra.panel(cislo)
	if rezim != Rezim.BYT: return  # než dovednosti přišly, začal třeba rozhovor
	hud.panel(cislo, data)
	hra.precti(cislo)


## Dovednosti zná jen terminálová hra.
func _dovednosti() -> Dictionary:
	var o := await most.zeptej_se({"co": "pohled", "jaky": "strom"})
	if not o.ok: return {"polozky": [], "prazdno": o.chyba}
	var polozky: Array[Dictionary] = []
	for d: Dictionary in o.zalozka.dovednosti:
		if d.stav == "priste": continue
		var ma: bool = d.stav == "ma"
		var prikazy := "\n".join((d.prikazy as Array).map(func(p: Dictionary) -> String: return "%s  (%s)" % [p.prikaz, p.dela]))
		polozky.append({"id": d.id, "nadpis": d.nazev, "podnadpis": "" if ma else str(d.jak), "text": d.co + ("\n\n" + prikazy if ma and prikazy else ""),
			"ikona": "star" if ma else "network", "stav": "umíš" if ma else "zamceno"})
	var umi := polozky.filter(func(p: Dictionary) -> bool: return p.stav == "umíš").size()
	return {"polozky": polozky, "popis": "Umíš %d z %d. Učíš se je na počítači." % [umi, polozky.size()], "prazdno": "Zatím nic. Sedni k počítači."}


func _znacky() -> void:
	var vidi := rezim in [Rezim.BYT, Rezim.ROZHOVOR]
	var kde_karel := hra.kde_je_karel()
	var u_dveri := _na_obrazovce(karel.hlava() if karel.visible else Vector3(5.6, 1.95, -2.75))
	hud.znacky(_na_obrazovce(hrac.hlava()), u_dveri, vidi, _na_obrazovce(Vector3(3.98, 1.36, -4.44)))
	hud.cil("nic" if not vidi or rezim == Rezim.ROZHOVOR else "karel" if kde_karel != &"pryc" else "pocitac" if hra.mise.is_empty() or not hra.zakazka.is_empty() else "nic")
	if rezim != Rezim.BYT or hud.bere_klavesy(): hud.vyzva("")
	elif kde_karel == &"dvere": hud.vyzva("Promluvit")
	elif kde_karel == &"klepe": hud.vyzva("Otevřít dveře", u_dveri + Vector2(60, 120))
	elif ovladani.kde and ovladani.kde != &"karel": hud.vyzva(NAZVY[ovladani.kde], _na_obrazovce(hrac.hlava()) + Vector2(80, 60))
	else: hud.vyzva("")


func _na_obrazovce(bod: Vector3) -> Vector2:
	return kamera.unproject_position(bod)


## Kdo s kým mluví, ten se na něj dívá.
func _pohledy() -> void:
	var spolu := karel.visible and (rezim == Rezim.ROZHOVOR or hra.kde_je_karel() == &"dvere" and rezim == Rezim.BYT)
	karel.podivej_se(hrac.hlava() - Vector3(0, 0.2, 0) if spolu else Vector3.INF)
	hrac.podivej_se(karel.hlava() - Vector3(0, 0.2, 0) if spolu and rezim == Rezim.ROZHOVOR else Vector3.INF)


# ---------------------------------------------------------------- místa a činnosti

func _dosel(misto: StringName) -> void:
	if rezim != Rezim.BYT: return
	if hud.bere_klavesy():
		_ceka_misto = misto
		return
	var spat := _spat_po_prichodu and misto == &"postel"
	_spat_po_prichodu = false
	if spat: _spat()
	elif misto: _nabidni(misto, true)


## E: mluv s Karlem, otevři dveře, nebo znovu ukaž, co se dá dělat tam, kde postava je.
func _vyzva() -> void:
	if rezim != Rezim.BYT: return
	match hra.kde_je_karel():
		# Od stolu je ke dveřím pár kroků, na to se nevstává.
		&"dvere":
			if karel.visible: _proved(&"promluvit")
		&"klepe": ovladani.jdi_k(&"dvere")
		_:
			if ovladani.kde and ovladani.kde != &"karel": _nabidni(ovladani.kde, false)


## Jedinou možnost udělá rovnou. Postel se ptá vždycky, spánek ukončí den.
func _nabidni(misto: StringName, rovnou: bool) -> void:
	var moznosti := hra.mozne_akce(misto)
	if rovnou and moznosti.size() == 1 and misto != &"postel": _proved(moznosti[0].id)
	else: hud.nabidka(NAZVY[misto], moznosti, _na_obrazovce(hrac.hlava()) + Vector2(50, 130))


func _proved(id: StringName) -> void:
	if rezim != Rezim.BYT or not hra.Obsah.AKCE.has(String(id)): return
	_odloz = true
	var v := hra.akce(id)
	if not v.ok:
		_dohlas()
		return hud.oznam(v.duvod, "info")
	cinnost.emit(id)
	match v.otevri:
		&"terminal":
			_dohlas()
			_k_pocitaci()
			return
		&"rozhovor":
			_dohlas()
			_zacni_rozhovor()
			return
		&"noc":
			_dohlas()
			_spat()
			return
	if v.minut > 0: await _prehraj(v)
	elif v.pohyb and not ovladani.kde == &"pocitac":
		hrac.hraj(v.pohyb)
	_dohlas()
	if v.text: hud.oznam(v.text, "info")
	if hra.usina: _spat()


## Činnost trvá pár vteřin, hodiny a světlo při ní doběhnou na čas, který spolkla.
func _prehraj(v: Dictionary) -> void:
	rezim = Rezim.CINNOST
	var doba := clampf(v.minut / 14.0, 2.0, 6.0)
	# Pohyb s koncem se dohraje celý, sousto se nesmí utnout napůl cesty k puse.
	var delka := hrac.delka(v.pohyb)
	if v.pohyb not in Postava.SMYCKY and delka > 0.0: doba = delka * maxf(1.0, roundf(doba / delka))
	var od := cas
	_pohyb_cinnosti = v.pohyb
	hrac.hraj(v.pohyb)
	if v.pohyb == &"lezi": hud.ztmav(NOCNI_TMA, 1.0)
	await _dobehni(od, hra.cas, doba, func(podil: float) -> void: hud.prubeh(_popis_prubehu(v), podil))
	hud.prubeh("", -1.0)
	_pohyb_cinnosti = &""
	if v.pohyb == &"lezi": hud.ztmav(0.0, 0.8)
	else: hrac.hraj(&"sedi" if ovladani.kde in [&"gauc", &"pocitac"] else &"stoji")
	rezim = Rezim.BYT


func _popis_prubehu(v: Dictionary) -> String:
	return str(hra.Obsah.AKCE[String(v.id)].get("nazev", "Pracuješ na zakázce"))


## Plynule posune viditelný čas. `behem` dostává podíl 0 až 1.
func _dobehni(od: float, do: float, doba: float, behem := Callable()) -> void:
	var t := create_tween()
	t.tween_method(func(podil: float) -> void:
		cas = lerpf(od, do, podil)
		hud.nastav({"hodiny": hra.hodiny(cas), "den": Hra.DNY[int(cas / Hra.DEN) % 7], "cislo_dne": int(cas / Hra.DEN) + 1})
		if behem.is_valid(): behem.call(podil), 0.0, 1.0, doba)
	await t.finished


func _hraj_jednou(pohyb: StringName) -> void:
	if hrac.get(&"_pohyb") != pohyb: hrac.hraj(pohyb)


# ---------------------------------------------------------------- počítač

func _k_pocitaci() -> void:
	rezim = Rezim.POCITAC
	_odloz = true
	hud.zavri_panel()
	await kamera.najed(U_MONITORU, MONITOR, 0.8).finished
	hud.visible = false
	pocitac.otevri()


func _od_pocitace() -> void:
	hrac.hraj(&"sedi")
	hud.visible = true
	kamera.odjed()
	rezim = Rezim.BYT
	_dohlas()


# ---------------------------------------------------------------- Karel

func _zacni_rozhovor() -> void:
	rezim = Rezim.ROZHOVOR
	if not karel.visible: await _karel_prijde()
	var ted := hra.rozhovor_ted()
	_veta(ted if not ted.is_empty() else hra.rozhovor())


func _veta(r: Dictionary) -> void:
	if r.is_empty() or r.konec:
		hud.volby([] as Array[String])
		hud.skryj_rozhovor()
		if not r.is_empty(): karel.hraj(r.pohyb)
		rezim = Rezim.BYT
		_zmena()
		return
	hud.rekni(r.kdo, r.text)
	_volby.assign(r.volby)
	var texty: Array[String] = []
	var napovedy: Array[String] = []
	for v in _volby:
		texty.append(v.text)
		napovedy.append(v.napoveda)
	hud.volby(texty, napovedy)
	karel.hraj(&"stoji_pizza" if hra.ma_karel_pizzu() else r.pohyb)


## Rovnou postaví Karla a dveře podle pravidel: začátek hry a načtení. Kdo klepe, je za dveřmi a vidět není.
func _postav_karla() -> void:
	karel.visible = hra.kde_je_karel() == &"dvere"
	_dvere = 1.0 if karel.visible else 0.0
	byt.dvere(_dvere)
	if karel.visible: _karel_stoji(0.0)


func _karel_stoji(prolnuti := 0.25) -> void:
	karel.global_position = KAREL_VE_DVERICH
	karel.global_rotation.y = KAREL_UHEL
	karel.pizza(hra.ma_karel_pizzu())
	karel.hraj(&"stoji_pizza" if hra.ma_karel_pizzu() else &"stoji", prolnuti)


func _karel_prijde() -> void:
	karel.global_position = PRAH
	karel.look_at(KAREL_VE_DVERICH, Vector3.UP, true)
	karel.pizza(hra.ma_karel_pizzu())
	karel.visible = true
	# Hráč otevřel a stojí mu v cestě, tak ustoupí, a teprve pak si stoupne proti němu.
	ovladani.jdi_na(USTUP)
	await _otevri_dvere(1.0)
	await _karel_jde([KAREL_VE_DVERICH], hra.ma_karel_pizzu())
	_karel_stoji()
	await _dojdi(&"karel")


func _karel_odejde(rozlouceni := true) -> void:
	if _karel_odchazi: return
	_karel_odchazi = true
	# Rozloučení musí doběhnout, než se otočí.
	if rozlouceni: await get_tree().create_timer(1.8).timeout
	karel.pizza(false)
	await _karel_jde([PRAH, ZA_ROHEM], false)
	karel.visible = false
	await _otevri_dvere(0.0)
	_karel_odchazi = false


func _karel_jde(body: Array[Vector3], s_pizzou: bool) -> void:
	karel.hraj(&"jde_pizza" if s_pizzou else &"jde")
	var odkud := karel.global_position
	var uhel := karel.global_rotation.y
	var t := create_tween()
	for bod in body:
		var smer := bod - odkud
		var cil := uhel + angle_difference(uhel, atan2(smer.x, smer.z))
		var doba := smer.length() / Postava.RYCHLOST_CHUZE
		t.tween_property(karel, "global_position", bod, doba)
		t.parallel().tween_property(karel, "global_rotation:y", cil, minf(doba, 0.45))
		odkud = bod
		uhel = cil
	await t.finished


func _otevri_dvere(na: float) -> void:
	dvere_se_hnuly.emit(na > _dvere)
	var t := create_tween().set_trans(Tween.TRANS_SINE).set_ease(Tween.EASE_IN_OUT)
	t.tween_method(func(x: float) -> void:
		_dvere = x
		byt.dvere(x), _dvere, na, 0.7)
	await t.finished


# ---------------------------------------------------------------- noc

func _spat() -> void:
	rezim = Rezim.NOC
	_odloz = true
	# Vyčerpaný padne tam, kde zrovna je, cestu už nedojde.
	if hra.usina: await ovladani.zastav()
	var report := {}
	var potiz := ""
	if hra.je_noc():
		# Spadlý proces hráč v bytě nevidí, tak se nahodí sám. Hned po načtení hry zase ještě není znát stav.
		if not most.bezi: most.znovu()
		var o := await most.zeptej_se({"co": "stav"})
		# Terminálová hra umí noc až po první misi, předtím není co hlídat.
		if o.ok and o.stav.muze_spat: o = await most.zeptej_se({"co": "spat"})
		if not o.ok: potiz = o.chyba
		for u: Dictionary in o.get("udalosti", []):
			if u.type == "night": report = u.report
	var noc := hra.spat(report)
	if not noc.ok:
		rezim = Rezim.BYT
		_dohlas()
		return hud.oznam(noc.duvod, "info")
	uloz_hned.emit()
	# Kdo na hráče marně čekal ve dveřích, odejde teď, a ne až ráno.
	if karel.visible and hra.kde_je_karel() == &"pryc": _karel_odejde(false)
	for i: int in noc.kroky.size(): await _nocni_krok(noc.kroky[i], noc.kroky[i + 1].kdy if i + 1 < noc.kroky.size() else noc.kroky[i].kdy)
	if not report.is_empty():
		hud.report(report)
		await hud.report_zavren
	if ovladani.kde == &"postel":
		ovladani.vstan()
		await ovladani.dosel
	else: hrac.hraj(&"stoji" if ovladani.kde not in [&"gauc", &"pocitac"] else &"sedi")
	rezim = Rezim.BYT
	_dohlas()
	if potiz: hud.oznam("Servery v noci nikdo nehlídal. %s" % potiz, "spatne")


func _nocni_krok(k: Dictionary, do: float) -> void:
	cas = k.kdy
	hud.nastav(k.stav)
	match k.krok:
		&"usnout", &"znovu_usnout":
			if k.misto == &"postel": await _dojdi(&"postel")
			elif ovladani.kde not in [&"postel", &"gauc", &"pocitac"]: hrac.hraj(&"lezi", 0.8)
			nocni_krok.emit(k.krok)
			hud.ztmav(NOCNI_TMA, 1.4)
			hud.napis_noci(k.text)
			await _dobehni(k.kdy, do, 4.5)
		&"vzbudit":
			nocni_krok.emit(k.krok)
			hud.napis_noci("")
			hud.budik(k.text)
			await hud.budik_vypnut
			hud.ztmav(0.0, 0.6)
		&"zasah":
			await _dojdi(&"pocitac")
			hud.oznam(k.text, "spatne")
			await kamera.najed(U_MONITORU + Vector3(-0.35, 0.25, 0.7), MONITOR, 1.0).finished
			hrac.hraj(&"pise")
			await _dobehni(k.kdy, do, 5.0, func(podil: float) -> void: hud.prubeh("Nahazuješ server", podil))
			hud.prubeh("", -1.0)
			await kamera.odjed().finished
		&"rano", &"probudit":
			nocni_krok.emit(k.krok)
			hud.napis_noci("")
			hud.ztmav(0.0, 1.6)
			hud.oznam(k.text, "info")
			await get_tree().create_timer(1.2).timeout


## Dojde k místu a počká, až tam postava sedí nebo leží.
func _dojdi(misto: StringName) -> void:
	if ovladani.kde == misto: return
	ovladani.jdi_k(misto)
	while ovladani.kde != misto: await ovladani.dosel
