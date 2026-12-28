class_name Ovladani
extends Node3D
## Vede hráče po bytě: klik na podlahu, klik na věc, šipky a WASD. U židle, postele a gauče přehraje celou posloupnost
## a postavu přitom posouvá sám, pohyby postavy jsou na místě.

## Příkaz je hotový a postava je u místa (sedí, leží, stojí). Prázdné místo: došla na podlahu nebo vstala.
signal dosel(misto: StringName)
## Postava si začala sedat nebo lehat, nebo začala vstávat.
signal seda(misto: StringName)
signal vstava(misto: StringName)
## Hráč klikl na místo, postava k němu vyráží.
signal vybrano(misto: StringName)
## Myš je nad místem; na_obrazovce je bod nad ním pro popisek. Prázdné místo: myš odjela.
signal najeto(misto: StringName, popisek: String, na_obrazovce: Vector2)

enum Stav {STOJI, JDE, RUCNE, OTACI, SEDA, SEDI, VSTAVA}
enum Prikaz {NIC, BOD, MISTO, VSTAT}

const Zvyrazneni := preload("res://pohyb/zvyrazneni.gd")
const ROZJEZD := 2.8
const BRZDA := 3.0
const ZATACENI := 9.0
const OTOCENI_ZIDLE := 0.7
## Klik dál od volné podlahy než tohle mířil do zdi nebo ven z bytu.
const DOSAH_KLIKU := 0.8

var postava: Node3D:
	set(p):
		postava = p
		var r: Variant = p.get(&"RYCHLOST_CHUZE") if p else null
		_rychlost_chuze = r if r != null else 1.25
var kamera: Camera3D
var karel: Node3D:
	set(k):
		karel = k
		navigace.osoba = k
## Židle z bytu (Byt.casti["židle"]). Bez ní se při sedání otočí jen postava.
var zidle: Node3D:
	set(z):
		zidle = z
		_zidle_vychozi = z.transform if z else Transform3D.IDENTITY
## Vypnuté nebere myš ani klávesy, rozdělanou cestu a sedání dokončí.
var povoleno := true
var kde := &""
var navigace := Navigace.new()

var _stav := Stav.STOJI
var _prikaz := Prikaz.NIC
var _cil_misto := &""
var _cil_bod := Vector3.ZERO
var _cil_uhel := 0.0
var _cesta := PackedVector3Array()
var _rychlost_chuze := 1.25
var _rychlost := 0.0
var _smer := Vector3.ZERO
var _sedadlo := &""
var _cas := 0.0
var _pohyb := &""
var _karel_pri_planu := Vector3.ZERO
var _zidle_vychozi := Transform3D.IDENTITY
var _uhel_zidle: float = Mista.SEZNAM[&"pocitac"].kotva.uhel
var _mys := Vector2(-1, -1)
var _pod_mysi := &""
var _popisek_kde := Vector2.ZERO
var _zvyrazneni := Zvyrazneni.new()


func _ready() -> void:
	add_child(_zvyrazneni)


func jdi_na(bod: Vector3) -> void:
	_zadej(Prikaz.BOD, &"", bod)


func jdi_k(misto: StringName) -> void:
	if misto == &"karel" and not _karel_je_tu(): return
	_zadej(Prikaz.MISTO, misto)


## Zvedne postavu ze židle, gauče nebo postele. Když stojí nebo už vstává, neudělá nic.
func vstan() -> void:
	if _stav in [Stav.SEDA, Stav.SEDI]: _zadej(Prikaz.VSTAT)


## Míří postava právě k tomuhle místu?
func jde_k(misto: StringName) -> bool:
	return _prikaz == Prikaz.MISTO and _cil_misto == misto


## Zastaví postavu tam, kde je. Sedání nebo vstávání nejdřív dokončí.
func zastav() -> void:
	match _stav:
		Stav.SEDA:
			_prikaz = Prikaz.MISTO
			_cil_misto = _sedadlo
			await dosel
		Stav.VSTAVA:
			_prikaz = Prikaz.VSTAT
			await dosel
		Stav.JDE, Stav.RUCNE, Stav.OTACI:
			_prikaz = Prikaz.NIC
			_stav = Stav.STOJI
			_rychlost = 0.0
			_smer = Vector3.ZERO
			_pohyb = &""


## Rovnou posadí, položí nebo postaví postavu na místo, bez chůze: začátek hry a načtení uložené pozice.
func umisti(misto: StringName) -> void:
	_prikaz = Prikaz.NIC
	_rychlost = 0.0
	kde = misto
	if Mista.SEZNAM[misto].has("kotva"):
		var k: Dictionary = Mista.SEZNAM[misto].kotva
		_stav = Stav.SEDI
		_sedadlo = misto
		_postav(k.bod, k.uhel)
		if k.has("tocna"): _otoc_zidli(k.uhel)
		_hraj(k.smycka)
	else:
		var p := Mista.postaveni(misto, karel, navigace)
		_stav = Stav.STOJI
		_postav(p.stoj, p.uhel)
		_hraj(&"stoji")


func _zadej(co: Prikaz, misto := &"", bod := Vector3.ZERO) -> void:
	_prikaz = co
	_cil_misto = misto
	_cil_bod = bod
	_zacni()


## Pustí se do zadaného příkazu. Sedání a vstávání se nepřerušuje, po jeho konci se sem vrátí.
func _zacni() -> void:
	match _stav:
		Stav.SEDA, Stav.VSTAVA: pass
		Stav.SEDI:
			if _prikaz == Prikaz.MISTO and _cil_misto == _sedadlo: _hotovo(_sedadlo)
			else: _prejdi(Stav.VSTAVA)
		_: _naplanuj()


func _naplanuj() -> void:
	kde = &""
	if _prikaz == Prikaz.MISTO:
		var p := Mista.postaveni(_cil_misto, karel, navigace)
		_cil_bod = p.stoj
		_cil_uhel = p.uhel
		if karel: _karel_pri_planu = karel.global_position
	_cesta = navigace.cesta(postava.global_position, _cil_bod)
	_stav = Stav.JDE


func _prejdi(kam: Stav) -> void:
	_stav = kam
	_cas = 0.0
	kde = &""
	_pohyb = &""  # u místa mohl postavě pohyb změnit někdo jiný (psaní, telefon)
	if kam == Stav.SEDA: seda.emit(_sedadlo)
	elif kam == Stav.VSTAVA: vstava.emit(_sedadlo)


func _hotovo(misto: StringName) -> void:
	_prikaz = Prikaz.NIC
	kde = misto
	if _stav != Stav.SEDI:
		_stav = Stav.STOJI
		_rychlost = 0.0
		_hraj(&"stoji")
	dosel.emit(misto)


func _process(delta: float) -> void:
	if not is_instance_valid(postava) or not kamera: return
	delta = minf(delta, 0.1)
	var sipky := _sipky()
	if sipky != Vector3.ZERO: _prevezmi_rucne()
	match _stav:
		Stav.JDE: _po_ceste(delta)
		Stav.RUCNE: _rucne(sipky, delta)
		Stav.OTACI: _otoc_k_mistu(delta)
		Stav.SEDA, Stav.VSTAVA: _prechod(delta)
	_sleduj_mys()


# --- chůze ---

func _po_ceste(delta: float) -> void:
	if _cil_misto == &"karel":
		if not _karel_je_tu(): return jdi_na(postava.global_position)
		if karel.global_position.distance_to(_karel_pri_planu) > 0.05: _naplanuj()
	var kde_je := postava.global_position
	# Kouká na bod kousek dopředu po cestě, takže do zatáčky vchází plynule.
	var pred := _cesta[-1]
	var zbyva := 0.0
	for i in range(_cesta.size() - 1, -1, -1):
		zbyva += _cesta[i].distance_to(_cesta[i - 1] if i else kde_je)
		if _cesta[i].distance_to(kde_je) > 0.2: pred = _cesta[i]
	var chyba := 0.0
	if pred.distance_to(kde_je) > 0.02:
		var smer := pred - kde_je
		postava.global_rotation.y = _dotoc(postava.global_rotation.y, atan2(smer.x, smer.z), delta)
		chyba = absf(angle_difference(postava.global_rotation.y, atan2(smer.x, smer.z)))
	# Kdo je zády k cestě, nejdřív se otočí. Před cílem brzdí.
	var smi := minf(_rychlost_chuze * clampf(cos(chyba) * 1.4, 0.0, 1.0), sqrt(2.0 * BRZDA * zbyva) + 0.03)
	_rychlost = move_toward(_rychlost, smi, (ROZJEZD if smi > _rychlost else ROZJEZD * 3.0) * delta)
	var krok := _rychlost * delta
	while krok > 0.0 and not _cesta.is_empty():
		var usek := kde_je.distance_to(_cesta[0])
		if usek > krok:
			kde_je = kde_je.move_toward(_cesta[0], krok)
			break
		krok -= usek
		kde_je = _cesta[0]
		_cesta.remove_at(0)
	postava.global_position = kde_je
	_hraj(&"jde")
	if not _cesta.is_empty(): return
	if _prikaz == Prikaz.BOD: return _hotovo(&"")
	_stav = Stav.OTACI
	_rychlost = 0.0
	_hraj(&"stoji")


func _otoc_k_mistu(delta: float) -> void:
	if _cil_misto == &"karel" and _karel_je_tu():
		var k := karel.global_position - postava.global_position
		_cil_uhel = atan2(k.x, k.z)
	postava.global_rotation.y = _dotoc(postava.global_rotation.y, _cil_uhel, delta)
	var hotovo := absf(angle_difference(postava.global_rotation.y, _cil_uhel)) < 0.01
	var kotva: Dictionary = Mista.SEZNAM[_cil_misto].get("kotva", {})
	if kotva.has("tocna"):
		_otoc_zidli(_dotoc(_uhel_zidle, _cil_uhel, delta))
		hotovo = hotovo and absf(angle_difference(_uhel_zidle, _cil_uhel)) < 0.01
	if not hotovo: return
	if kotva.is_empty(): return _hotovo(_cil_misto)
	_sedadlo = _cil_misto
	_prejdi(Stav.SEDA)


func _sipky() -> Vector3:
	if not povoleno: return Vector3.ZERO
	var v := Vector2.ZERO
	for d: Array in [[KEY_W, KEY_UP, Vector2.UP], [KEY_S, KEY_DOWN, Vector2.DOWN], [KEY_A, KEY_LEFT, Vector2.LEFT], [KEY_D, KEY_RIGHT, Vector2.RIGHT]]:
		if Input.is_physical_key_pressed(d[0]) or Input.is_physical_key_pressed(d[1]): v += d[2]
	if v == Vector2.ZERO: return Vector3.ZERO
	return Vector3(v.x, 0, v.y).normalized().rotated(Vector3.UP, kamera.global_rotation.y)


func _prevezmi_rucne() -> void:
	match _stav:
		Stav.SEDA, Stav.SEDI, Stav.VSTAVA:
			if _prikaz != Prikaz.VSTAT: _zadej(Prikaz.VSTAT)
		Stav.RUCNE: pass
		_:
			_smer = postava.global_basis.z * _rychlost
			_prikaz = Prikaz.NIC
			_prejdi(Stav.RUCNE)


func _rucne(sipky: Vector3, delta: float) -> void:
	_smer = _smer.move_toward(sipky * _rychlost_chuze, (ROZJEZD if sipky != Vector3.ZERO else ROZJEZD * 2.0) * delta)
	var odkud := postava.global_position
	postava.global_position = navigace.posun(odkud, odkud + _smer * delta)
	_rychlost = odkud.distance_to(postava.global_position) / maxf(delta, 0.0001)
	if _smer.length() > 0.1: postava.global_rotation.y = _dotoc(postava.global_rotation.y, atan2(_smer.x, _smer.z), delta)
	_hraj(&"jde" if _rychlost > 0.2 else &"stoji")
	if _smer == Vector3.ZERO:
		_stav = Stav.STOJI
		_rychlost = 0.0


# --- sedání, ležení, vstávání ---

## Posun mezi místem, kde postava stojí, a kotvou. Točná židle se s postavou dotočí ke stolu až po dosednutí, před vstáváním naopak.
func _prechod(delta: float) -> void:
	var p := Mista.postaveni(_sedadlo, karel, navigace)
	var k: Dictionary = Mista.SEZNAM[_sedadlo].kotva
	var toceni := OTOCENI_ZIDLE if k.has("tocna") else 0.0
	var seda := _stav == Stav.SEDA
	var trva := _delka(k.tam if seda else k.zpet)
	_cas += delta
	var cas := _cas if seda else trva + toceni - _cas
	var posun := smoothstep(0.0, trva, cas)
	var otoceni := smoothstep(trva, trva + toceni, cas) if toceni else posun
	_postav((p.stoj as Vector3).lerp(k.bod, posun), lerp_angle(p.uhel, k.uhel, otoceni))
	if toceni: _otoc_zidli(postava.global_rotation.y)
	_hraj(k.smycka if cas >= trva else k.tam if seda else k.zpet)
	if _cas < trva + toceni: return
	if seda:
		_stav = Stav.SEDI
		_hraj(k.smycka)
		_zacni()
	else:
		_stav = Stav.STOJI
		_hraj(&"stoji")
		if _prikaz == Prikaz.VSTAT: _hotovo(&"")
		else: _zacni()


func _otoc_zidli(uhel: float) -> void:
	_uhel_zidle = uhel
	if not is_instance_valid(zidle): return
	var k: Dictionary = Mista.SEZNAM[&"pocitac"].kotva
	var osa := Basis(Vector3.UP, uhel - k.uhel)
	zidle.transform = Transform3D(osa, k.bod - osa * k.bod) * _zidle_vychozi


func _delka(pohyb: StringName) -> float:
	return maxf(postava.call(&"delka", pohyb), 0.05)


func _hraj(pohyb: StringName) -> void:
	if pohyb == _pohyb: return
	_pohyb = pohyb
	postava.call(&"hraj", pohyb)


func _postav(bod: Vector3, uhel: float) -> void:
	postava.global_position = bod
	postava.global_rotation = Vector3(0, uhel, 0)


func _dotoc(z: float, na: float, delta: float) -> float:
	var zbyva := angle_difference(z, na)
	return z + signf(zbyva) * minf(absf(zbyva), maxf(absf(zbyva) * (1.0 - exp(-ZATACENI * delta)), 0.8 * delta))


func _karel_je_tu() -> bool:
	return is_instance_valid(karel) and karel.is_visible_in_tree()


# --- myš ---

## Rozhraní si své kliknutí vezme samo, sem dojde jen to, co patří světu. Pravé tlačítko a kolečko má kamera.
func _unhandled_input(udalost: InputEvent) -> void:
	var mys := udalost as InputEventMouse
	if not mys: return
	_mys = mys.position
	var tlacitko := udalost as InputEventMouseButton
	if povoleno and tlacitko and tlacitko.pressed and tlacitko.button_index == MOUSE_BUTTON_LEFT and kamera and postava:
		_klikni(tlacitko.position)
		get_viewport().set_input_as_handled()


func _klikni(kam: Vector2) -> void:
	var od := kamera.project_ray_origin(kam)
	var smer := kamera.project_ray_normal(kam)
	var misto := Mista.pod_paprskem(od, smer, karel)
	if misto:
		vybrano.emit(misto)
		return jdi_k(misto)
	var bod: Variant = Plane(Vector3.UP).intersects_ray(od, smer)
	if bod == null: return
	var cil := navigace.nejblizsi(bod)
	if cil.distance_to(bod) > DOSAH_KLIKU: return
	_zvyrazneni.oznac(cil)
	jdi_na(cil)


func _sleduj_mys() -> void:
	var misto := &""
	if povoleno and _mys.x >= 0.0 and not get_viewport().gui_get_hovered_control():
		misto = Mista.pod_paprskem(kamera.project_ray_origin(_mys), kamera.project_ray_normal(_mys), karel)
	var obaly: Array[Transform3D] = []
	var bod := Vector2.ZERO
	if misto:
		obaly = Mista.obaly(misto, karel)
		bod = kamera.unproject_position(obaly[0] * Vector3(0, 0.5, 0))
		obaly = obaly.slice(0, Mista.SEZNAM[misto].get("obrys", obaly.size()))
	_zvyrazneni.ukaz(obaly, misto and Mista.SEZNAM[misto].has("skrz"))
	if misto != _pod_mysi: Input.set_default_cursor_shape(Input.CURSOR_POINTING_HAND if misto else Input.CURSOR_ARROW)
	elif bod.distance_to(_popisek_kde) < 1.5: return
	_pod_mysi = misto
	_popisek_kde = bod
	najeto.emit(misto, Mista.SEZNAM[misto].popisek if misto else "", bod)
