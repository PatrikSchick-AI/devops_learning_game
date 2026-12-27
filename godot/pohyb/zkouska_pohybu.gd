extends SceneTree
## Zkouška chůze bez obrazovky: godot --headless --path <projekt> -s res://pohyb/zkouska_pohybu.gd
## Projde všechna místa ze všech míst a příkazy v každé chvíli mění. Čas posouvá sama, takže nezávisí na rychlosti počítače.

const KROK := 1.0 / 60.0
const Postava_ := preload("res://pohyb/zkouska_postava.gd")
const O := preload("res://pohyb/ovladani.gd")
## Bližší střed buňky s nábytkem než tohle znamená, že postava jde skrz něj: poloměr 22 cm bez půlky úhlopříčky vlastní buňky.
const NEJBLIZ := 0.185
## V uličce mezi postelí a gaučem se vejdou jen nohy (důvod je v nastroje/prekazky.gd). Skutečná peřina a gauč jsou od cesty 12 cm a víc.
const ULICKA := Rect2(1.0, -1.2, 1.45, 0.25)
const NEJBLIZ_V_ULICCE := 0.075

var chyby := 0
var o: Ovladani
var postava: Node3D
var karel := Node3D.new()
var doslo: Array[StringName] = []
var nabytek := PackedVector2Array()
var nejvetsi_skok := 0.0
var nejrychleji := 0.0
var v_nabytku := 0


func _initialize() -> void:
	var kamera := Camera3D.new()
	root.add_child(kamera)
	kamera.look_at_from_position(Vector3(2.86, 3.12, 3.2), Vector3(2.9, 1.2, -1.95))
	postava = Postava_.new()
	root.add_child(postava)
	root.add_child(karel)
	karel.position = Vector3(5.0, 0, -2.0)
	karel.rotation.y = deg_to_rad(296)
	o = Ovladani.new()
	root.add_child(o)
	for n: Node in [postava, o]: n.set_process(false)
	o.postava = postava
	o.kamera = kamera
	o.karel = karel
	o.dosel.connect(func(m: StringName) -> void: doslo.append(m))
	var d: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://pohyb/mrizka.json"))
	for z in d.radky.size():
		for x: int in (d.radky[z] as String).length():
			if d.radky[z][x] == "#": nabytek.append(Vector2(d.x + (x + 0.5) * d.bunka, d.z + (z + 0.5) * d.bunka))
	await process_frame
	_rozmisteni()
	_vsude_odevsad()
	_zmeny_prikazu()
	_vypnute_ovladani()
	_karel()
	_sipky()
	_nahodne_cesty()
	print("POHYB chyb: %d" % chyby)
	quit(1 if chyby else 0)


func _over(co: String, ok: bool, k_tomu: Variant = "") -> void:
	if ok: print("POHYB OK    ", co)
	else: print("POHYB CHYBA ", co, "  ", k_tomu); chyby += 1


## Jeden snímek. Hlídá, že postava neskáče a mimo sedání a vstávání není v nábytku.
func _snimek() -> void:
	var pred := postava.global_position
	postava.call("_process", KROK)
	o._process(KROK)
	nejvetsi_skok = maxf(nejvetsi_skok, pred.distance_to(postava.global_position))
	if o._stav == O.Stav.JDE: nejrychleji = maxf(nejrychleji, o._rychlost)
	if o._stav in [O.Stav.JDE, O.Stav.RUCNE, O.Stav.OTACI] and _v_nabytku(postava.global_position): v_nabytku += 1


func _v_nabytku(bod: Vector3) -> bool:
	var b := Vector2(bod.x, bod.z)
	var smi := NEJBLIZ_V_ULICCE if ULICKA.has_point(b) else NEJBLIZ
	for n in nabytek:
		if n.distance_squared_to(b) < smi * smi: return true
	return false


## Nechá čas běžet, dokud příkaz neskončí. Vrátí počet vteřin, -1 když neskončí do půl minuty.
func _dokonci() -> float:
	for i in 1800:
		if o._prikaz == O.Prikaz.NIC and o._stav in [O.Stav.STOJI, O.Stav.SEDI]: return i * KROK
		_snimek()
	return -1.0


## Je postava přesně tam, kde má u místa být, a dělá, co má?
func _stoji_u(misto: StringName) -> String:
	var kotva: Dictionary = Mista.SEZNAM[misto].get("kotva", {})
	var p := Mista.postaveni(misto, karel, o.navigace)
	var bod: Vector3 = kotva.get("bod", p.stoj)
	var uhel: float = kotva.get("uhel", p.uhel)
	if o.kde != misto: return "kde je '%s'" % o.kde
	if postava.global_position.distance_to(bod) > 0.001: return "stojí v %s místo %s" % [postava.global_position, bod]
	if absf(angle_difference(postava.global_rotation.y, uhel)) > 0.02: return "kouká %.2f místo %.2f" % [postava.global_rotation.y, uhel]
	if postava.pohyb != kotva.get("smycka", &"stoji"): return "hraje %s" % postava.pohyb
	return ""


## Cesta mezi libovolnými dvěma body podlahy vede až do cíle. Vyhlazený bod přitom smí padnout i těsně za kraj mřížky.
func _nahodne_cesty() -> void:
	seed(1)
	var bod := func() -> Vector3: return o.navigace.nejblizsi(Vector3(randf_range(0, 6), 0, randf_range(-5, 0)))
	var spatne := 0
	for i in 1500:
		var cil: Vector3 = bod.call()
		var cesta := o.navigace.cesta(bod.call(), cil)
		if cesta.is_empty() or cesta[-1].distance_to(cil) > 0.01: spatne += 1
	_over("1500 náhodných cest vede do cíle", spatne == 0, spatne)


func _rozmisteni() -> void:
	var s: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://../smer/scena.json"))
	var h: Dictionary = s.postavy.hrac
	var zidle: Dictionary = Mista.SEZNAM[&"pocitac"].kotva
	_over("židle sedí na scena.json", zidle.bod.is_equal_approx(Vector3(h.x, 0, -h.y)) and is_equal_approx(zidle.uhel, deg_to_rad(180.0 + h.otoceni)))
	_over("postel sedí na scena.json", Mista.SEZNAM[&"postel"].kotva.bod.is_equal_approx(Vector3(s.veci.postel.x, 0, -s.veci.postel.y)))
	for id in Mista.SEZNAM:
		var p := Mista.postaveni(id, karel, o.navigace)
		if Mista.SEZNAM[id].get("kotva", {}).get("tam", &"") == &"sedni":
			_over("k místu %s se sedá z 0,60 m" % id, absf(Vector2(p.stoj.x, p.stoj.z).distance_to(Vector2(Mista.SEZNAM[id].kotva.bod.x, Mista.SEZNAM[id].kotva.bod.z)) - 0.6) < 0.005)
		_over("u místa %s se dá stát" % id, o.navigace.volno(p.stoj) and not _v_nabytku(p.stoj), p.stoj)


func _vsude_odevsad() -> void:
	var nejhorsi := 0.0
	var delsi := 0.0
	var postel_ok := 0
	for odkud in Mista.SEZNAM:
		for kam in Mista.SEZNAM:
			if odkud == kam: continue
			o.umisti(odkud)
			var a: Vector3 = Mista.postaveni(odkud, karel, o.navigace).stoj
			var b: Vector3 = Mista.postaveni(kam, karel, o.navigace).stoj
			var c := o.navigace.cesta(a, b)
			var delka := 0.0
			for i in range(1, c.size()):
				delka += c[i].distance_to(c[i - 1])
				for k in 5:
					if _v_nabytku(c[i - 1].lerp(c[i], k / 4.0)): _over("cesta %s → %s vede volnem" % [odkud, kam], false, c[i])
				if i > 1: nejhorsi = maxf(nejhorsi, (c[i] - c[i - 1]).angle_to(c[i - 1] - c[i - 2]))
			# Nejkratší cesta po buňkách mřížky, bez narovnání a hlazení.
			var po_bunkach := 0.0
			var b_ := o.navigace._mrizka.get_point_path(o.navigace._na_bunku(a), o.navigace._na_bunku(b))
			for i in range(1, b_.size()): po_bunkach += b_[i].distance_to(b_[i - 1]) * o.navigace._bunka
			delsi = maxf(delsi, delka / maxf(po_bunkach, 0.5))
			if c[0].distance_to(a) > 0.001 or c[-1].distance_to(b) > 0.001: _over("cesta %s → %s má správné konce" % [odkud, kam], false)
			doslo.clear()
			o.jdi_k(kam)
			var cas := _dokonci()
			var problem := _stoji_u(kam)
			if cas < 0.0 or problem or doslo != [kam]: _over("%s → %s" % [odkud, kam], false, [cas, problem, doslo])
			elif kam == &"postel" or odkud == &"postel": postel_ok += 1
	_over("do postele a z postele se dojde ze všech míst", postel_ok == 2 * (Mista.SEZNAM.size() - 1), postel_ok)
	_over("ze všech míst se dojde ke všem", chyby == 0)
	_over("cesta nemá zuby, největší zlom %.0f°" % rad_to_deg(nejhorsi), nejhorsi < deg_to_rad(35))
	_over("cesta nedělá okliky, nejvíc %.2f násobek nejkratší po mřížce" % delsi, delsi < 1.08)
	_over("postava neprošla nábytkem", v_nabytku == 0, v_nabytku)
	_over("chodí rychlostí, na kterou je spočítaná chůze", is_equal_approx(nejrychleji, Postava_.RYCHLOST_CHUZE), nejrychleji)
	# Nejrychlejší dovolený posun je přesun ze stání do lehu, 1,15 m za 2,4 s.
	_over("postava neskočila, nejdelší krok %.1f cm" % (nejvetsi_skok * 100), nejvetsi_skok < 0.03)


## Náhodné příkazy v náhodných chvílích (pokaždé stejných). Po každé desítce počká a zkontroluje, že platí ten poslední.
func _zmeny_prikazu() -> void:
	var pred := chyby
	var kdy: Dictionary[int, int] = {}
	var nahoda := RandomNumberGenerator.new()
	nahoda.seed = 360
	nejvetsi_skok = 0.0
	v_nabytku = 0
	o.umisti(&"sporak")
	postava.zaznam.clear()
	var cile: Array[StringName] = [&"", &"vstan", &"pocitac", &"postel", &"gauc", &"pocitac", &"postel", &"gauc", &"lednice", &"dvere"]
	for serie in 150:
		var posledni := &""
		var sedel := false
		for i in 10:
			posledni = cile[nahoda.randi() % cile.size()]
			kdy[o._stav] = kdy.get(o._stav, 0) + 1
			sedel = o._stav in [O.Stav.SEDA, O.Stav.SEDI]
			doslo.clear()
			match posledni:
				&"": o.jdi_na(Vector3(4.6, 0, -1.6))
				&"vstan": o.vstan()
				_: o.jdi_k(posledni)
			for k in (nahoda.randi_range(0, 400) if i < 9 else 0): _snimek()
		var cas := _dokonci()
		var problem := ""
		if cas < 0.0: problem = "neskončilo"
		elif posledni == &"" and postava.global_position.distance_to(Vector3(4.6, 0, -1.6)) > 0.001: problem = "došel jinam"
		elif posledni == &"vstan" and sedel and (o._stav != O.Stav.STOJI or not o.navigace.volno(postava.global_position)): problem = "nevstal"
		elif posledni not in [&"", &"vstan"]: problem = _stoji_u(posledni)
		if not problem and doslo.size() != 1 and posledni != &"vstan": problem = "konec ohlásil %d krát" % doslo.size()
		if not problem: problem = _poradi_pohybu()
		if problem: _over("série %d, naposled '%s'" % [serie, posledni], false, problem)
	_over("1500 náhodných příkazů postavu nerozbilo", chyby == pred)
	_over("příkazy přišly i během chůze, otáčení, sedání, sezení a vstávání", [1, 3, 4, 5, 6].all(func(st: int) -> bool: return kdy.get(st, 0) >= 20), kdy)
	_over("ani při změnách neprošel nábytkem a neskočil, nejdelší krok %.1f cm" % (nejvetsi_skok * 100), v_nabytku == 0 and nejvetsi_skok < 0.03, v_nabytku)


## Kdo si sedl, musí před chůzí vstát, a pohyb sednutí se dohraje.
func _poradi_pohybu() -> String:
	const PO: Dictionary[StringName, Array] = {&"sedni": [&"sedi"], &"sedi": [&"vstan", &"sedi"], &"vstan": [&"stoji"], &"lehni": [&"lezi"], &"lezi": [&"vstan_z_postele", &"lezi"], &"vstan_z_postele": [&"stoji"]}
	var z: Array[StringName] = postava.zaznam
	for i in range(1, z.size()):
		if PO.has(z[i - 1]) and z[i] not in PO[z[i - 1]]: return "po %s přišlo %s" % [z[i - 1], z[i]]
	return ""


func _vypnute_ovladani() -> void:
	o.umisti(&"lednice")
	o.jdi_k(&"postel")
	for i in 30: _snimek()
	o.povoleno = false
	var e := InputEventMouseButton.new()
	e.button_index = MOUSE_BUTTON_LEFT
	e.pressed = true
	e.position = o.kamera.unproject_position(Vector3(4.6, 0, -1.6))
	root.push_input(e, true)
	_dokonci()
	_over("vypnuté ovládání nebere klik a dokončí cestu do postele", _stoji_u(&"postel") == "", _stoji_u(&"postel"))
	o.povoleno = true
	root.push_input(e, true)
	_dokonci()
	_over("zapnuté klik vezme, vstane z postele a dojde na podlahu", postava.global_position.distance_to(Vector3(4.6, 0, -1.6)) < 0.02, postava.global_position)


func _karel() -> void:
	# Karel popochází, hráč ho dojde a zastaví se metr před ním čelem k němu.
	karel.position = Vector3(5.0, 0, -2.0)
	o.umisti(&"lednice")
	o.jdi_k(&"karel")
	for i in 90:
		karel.position += Vector3(-0.4, 0, 0.35) * KROK
		_snimek()
	_dokonci()
	var k := karel.position - postava.global_position
	_over("ke Karlovi dojde na metr a otočí se", absf(k.length() - 1.0) < 0.06 and postava.global_basis.z.angle_to(k) < 0.03, k)
	# Karel stojí v cestě mezi dveřmi a gaučem.
	karel.position = Vector3(4.6, 0, -1.9)
	var nejbliz := INF
	for b in o.navigace.cesta(Mista.SEZNAM[&"dvere"].stoj, Mista.SEZNAM[&"gauc"].stoj): nejbliz = minf(nejbliz, b.distance_to(karel.position))
	_over("cesta Karla obejde, nejblíž %.2f m" % nejbliz, nejbliz > 0.4)
	karel.hide()
	o.umisti(&"lednice")
	o.jdi_k(&"karel")
	_over("ke schovanému Karlovi se nejde", o._stav == O.Stav.STOJI)


func _sipky() -> void:
	o.umisti(&"pocitac")
	v_nabytku = 0
	_klavesa(KEY_D, true)
	for i in 60 * 3: _snimek()
	_over("šipka nejdřív zvedne ze židle", postava.pohyb == &"stoji" or postava.pohyb == &"jde", postava.pohyb)
	for i in 60 * 3: _snimek()
	_klavesa(KEY_D, false)
	for i in 60: _snimek()
	_over("vpravo zastaví o nábytek", o._stav == O.Stav.STOJI and postava.pohyb == &"stoji" and postava.global_position.x > 4.7, postava.global_position)
	# Šikmo proti konferenčnímu stolku a dál podél něj.
	postava.global_position = Vector3(4.3, 0, -2.5)
	_klavesa(KEY_A, true)
	_klavesa(KEY_S, true)
	for i in 60 * 5: _snimek()
	_klavesa(KEY_A, false)
	_klavesa(KEY_S, false)
	for i in 60: _snimek()
	_over("šikmo klouže podél překážky", postava.global_position.distance_to(Vector3(4.3, 0, -2.5)) > 1.4, postava.global_position)
	_over("ani šipkami neprojde nábytkem", v_nabytku == 0, v_nabytku)


func _klavesa(k: Key, dolu: bool) -> void:
	var e := InputEventKey.new()
	e.physical_keycode = k
	e.keycode = k
	e.pressed = dolu
	Input.parse_input_event(e)
	Input.flush_buffered_events()
