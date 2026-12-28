extends "res://nastroje/zaklad.gd"
## Kontrola pohybů bez obrazu: godot --headless --path <projekt> -s res://postavy/zkouska_kostry.gd
## Podrážky se počítají z kostry a vah stejně jako ve hře a uzel se po bytě posouvá tak, jak to dělá Ovladani.

const SPOLECNE: Array[StringName] = [&"stoji", &"jde", &"mava", &"bere", &"ji", &"mluvi", &"telefon"]
const JEN_HRAC: Array[StringName] = [&"sedni", &"sedi", &"pise", &"k_psani", &"vstan", &"lehni", &"lezi", &"vstan_z_postele"]
const JEN_KAREL: Array[StringName] = [&"stoji_pizza", &"jde_pizza", &"mava_pizza", &"dava"]
## Konec jednoho pohybu je začátek druhého: [pohyb, je to jeho konec, druhý pohyb].
const NAVAZUJE := [
	[&"sedni", false, &"stoji"], [&"sedni", true, &"sedi"], [&"vstan", false, &"sedi"], [&"vstan", true, &"stoji"],
	[&"k_psani", false, &"sedi"], [&"k_psani", true, &"pise"],
	[&"lehni", false, &"stoji"], [&"lehni", true, &"lezi"], [&"vstan_z_postele", false, &"lezi"], [&"vstan_z_postele", true, &"stoji"],
	[&"mava", false, &"stoji"], [&"mava", true, &"stoji"], [&"bere", false, &"stoji"], [&"bere", true, &"stoji"],
	[&"ji", false, &"stoji"], [&"ji", true, &"stoji"],
	[&"mava_pizza", false, &"stoji_pizza"], [&"mava_pizza", true, &"stoji_pizza"], [&"dava", false, &"stoji_pizza"],
]
const KROK := 1.0 / 60.0
## Bod podrážky níž než tohle stojí na zemi.
const NA_ZEMI := 0.002

var _p: Postava
var _podrazky: Array[Dictionary] = []


func _initialize() -> void:
	for kdo: String in ["hrac", "karel"]:
		_p = preload("res://postavy/postava.tscn").instantiate()
		_p.kdo = kdo
		root.add_child(_p)
		await process_frame
		await _naziv()
		_p.process_mode = Node.PROCESS_MODE_DISABLED
		_p._prehravac.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
		_podrazky = [_podrazka("_l"), _podrazka("_r")]
		for pohyb in SPOLECNE + (JEN_HRAC if kdo == "hrac" else JEN_KAREL): _over("má pohyb %s" % pohyb, _p.delka(pohyb) > 0.3, _p.delka(pohyb))
		for pohyb in Postava.SMYCKY:
			if _p.delka(pohyb) > 0.0: _over("smyčka %s navazuje" % pohyb, _rozdil(pohyb, 0.0, pohyb, _p.delka(pohyb)) < 0.004, _rozdil(pohyb, 0.0, pohyb, _p.delka(pohyb)))
		for n: Array in NAVAZUJE:
			if _p.delka(n[0]) == 0.0: continue
			var r := _rozdil(n[0], _p.delka(n[0]) if n[1] else 0.0, n[2], 0.0)
			_over("%s pohybu %s sedí na %s" % ["konec" if n[1] else "začátek", n[0], n[2]], r < 0.004, r)
		for pohyb: StringName in [&"jde", &"jde_pizza"]:
			if _p.delka(pohyb) > 0.0:
				_nohy(pohyb, func(cas: float) -> Vector3: return Vector3(0, 0, Postava.RYCHLOST_CHUZE * cas))
				_dopady(pohyb)
		for pohyb: StringName in [&"stoji", &"stoji_pizza", &"mava", &"mluvi", &"telefon", &"bere", &"ji", &"dava", &"sedi", &"pise"]:
			if _p.delka(pohyb) > 0.0: _nohy(pohyb, func(_cas: float) -> Vector3: return Vector3.ZERO)
		if kdo == "hrac":
			_prechod(&"sedni", &"pocitac", false)
			_prechod(&"vstan", &"pocitac", true)
			_prechod(&"lehni", &"postel", false)
			_prechod(&"vstan_z_postele", &"postel", true)
		_p.free()
	konec()


## Co jde poznat jen za běhu: řazení pohybů, signál o konci, věci v ruce a koule pro stín.
func _naziv() -> void:
	_p.hraj(&"bere", 0.0)
	_p._prehravac.seek(_p.delka(&"bere") - 0.05, true)
	var konec: Array[StringName] = []
	_p.dohrano.connect(func(x: StringName) -> void: konec.append(x))
	await create_timer(0.3).timeout
	_over("dohrano ohlásí konec pohybu", konec == [&"bere"], konec)
	_p.hraj(&"telefon")
	_over("telefon je v ruce jen při telefonování", _videt("telefon") and not _videt("kousek"))
	_p.hraj(&"stoji")
	_over("po hovoru telefon zmizí", not _videt("telefon"))
	_over("osm koulí pro stín", _p.koule().size() == 8, _p.koule().size())
	_p.visible = false
	_over("schovaná postava nestíní", _p.koule().is_empty())
	_p.visible = true
	if _p.kdo == "karel":
		_p.pizza(true)
		_over("Karel dostane krabici", _videt("pizza"))
		_p.pizza(false)
		_over("a zase ji odevzdá", not _videt("pizza"))
		return
	_p.hraj(&"sedi", 0.0)
	_p.hraj(&"pise")
	_over("k psaní se ruce zvednou přes hranu stolu", _p._prehravac.current_animation == "k_psani", _p._prehravac.current_animation)
	await create_timer(_p.delka(&"k_psani") + 0.3).timeout
	_over("a pak píše", _p._prehravac.current_animation == "pise", _p._prehravac.current_animation)


func _videt(vec: String) -> bool:
	return _p._kostra.find_children(vec + "*", "MeshInstance3D", true, false).any(func(k: Node3D) -> bool: return k.visible)


func _nastav(pohyb: StringName, cas: float) -> void:
	_p._prehravac.play(pohyb, 0.0)
	_p._prehravac.seek(cas, true)


## Největší vzdálenost stejného kloubu ve dvou okamžicích (m).
func _rozdil(a: StringName, cas_a: float, b: StringName, cas_b: float) -> float:
	_nastav(a, cas_a)
	var klouby := range(1, _p._kostra.get_bone_count()).map(func(i: int) -> Vector3: return _p._kostra.get_bone_global_pose(i).origin)
	_nastav(b, cas_b)
	var nejvic := 0.0
	for i: int in klouby.size(): nejvic = maxf(nejvic, _p._kostra.get_bone_global_pose(i + 1).origin.distance_to(klouby[i]))
	return nejvic


## Body gumové podrážky jedné nohy a jejich váhy na kostech.
func _podrazka(strana: String) -> Dictionary:
	var vysledek := {"body": PackedVector3Array(), "kosti": [], "vahy": []}
	for cast: MeshInstance3D in _p._kostra.find_children("obleceni*", "MeshInstance3D", true, false):
		for s in cast.mesh.get_surface_count():
			if cast.mesh.surface_get_material(s).resource_name != "guma": continue
			var pole := cast.mesh.surface_get_arrays(s)
			var body: PackedVector3Array = pole[Mesh.ARRAY_VERTEX]
			var na_bod: int = pole[Mesh.ARRAY_BONES].size() / body.size()
			for i in range(0, body.size(), 3):
				if body[i].y > 0.02 or (body[i].x > 0.0) != (strana == "_l"): continue
				vysledek.body.append(body[i])
				vysledek.kosti.append(pole[Mesh.ARRAY_BONES].slice(i * na_bod, (i + 1) * na_bod))
				vysledek.vahy.append(pole[Mesh.ARRAY_WEIGHTS].slice(i * na_bod, (i + 1) * na_bod))
			vysledek.skin = cast.skin
	_over("podrážka %s má body" % strana, vysledek.body.size() > 20, vysledek.body.size())
	return vysledek


func _ve_svete(podrazka: Dictionary) -> PackedVector3Array:
	var vysledek := PackedVector3Array()
	var skin: Skin = podrazka.skin
	var kosti: Dictionary[int, Transform3D] = {}
	for i: int in podrazka.body.size():
		var bod := Vector3.ZERO
		for j: int in podrazka.kosti[i].size():
			var k: int = podrazka.kosti[i][j]
			if podrazka.vahy[i][j] == 0.0: continue
			if k not in kosti:
				var kost := _p._kostra.find_bone(skin.get_bind_name(k)) if skin.get_bind_name(k) else skin.get_bind_bone(k)
				kosti[k] = _p._kostra.get_bone_global_pose(kost) * skin.get_bind_pose(k)
			bod += kosti[k] * podrazka.body[i] * podrazka.vahy[i][j]
		vysledek.append(_p.global_transform * bod)
	return vysledek


## Projde pohyb po snímcích. Noha na zemi nesmí klouzat ani se do ní bořit. `kde` říká, kam uzel v daném čase posune hra.
func _nohy(pohyb: StringName, kde: Callable) -> void:
	var minule: Array[PackedVector3Array] = [PackedVector3Array(), PackedVector3Array()]
	# Počítá se klouzání aspoň dva snímky po sobě: v tom jednom, kdy bota dopadá, se ještě hýbat smí.
	var klouze := 0.0
	var predtim := [0.0, 0.0]
	var nejniz := INF
	var ve_vzduchu := 0.0
	var cas := 0.0
	while cas <= _p.delka(pohyb) - KROK:
		_nastav(pohyb, cas)
		var misto: Variant = kde.call(cas)
		if misto is Transform3D: _p.global_transform = misto
		else: _p.global_position = misto
		var spodek := INF
		for n in 2:
			var ted := _ve_svete(_podrazky[n])
			var posun := INF
			for i in ted.size():
				spodek = minf(spodek, ted[i].y)
				if minule[n].size() and maxf(ted[i].y, minule[n][i].y) < NA_ZEMI:
					posun = minf(posun, Vector2(ted[i].x - minule[n][i].x, ted[i].z - minule[n][i].z).length())
			if posun == INF: posun = 0.0
			klouze = maxf(klouze, minf(posun, predtim[n]) / KROK)
			predtim[n] = posun
			minule[n] = ted
		nejniz = minf(nejniz, spodek)
		ve_vzduchu = maxf(ve_vzduchu, spodek)
		cas += KROK
	_p.global_transform = Transform3D.IDENTITY
	_over("%s: noha na zemi neklouže" % pohyb, klouze < 0.05, "%.3f m/s" % klouze)
	_over("%s: podrážky nejsou v podlaze ani ve vzduchu" % pohyb, nejniz > -0.008 and (ve_vzduchu < 0.015 or pohyb in Postava.VLEZE), "%.1f až %.1f mm" % [nejniz * 1000, ve_vzduchu * 1000])


## Zvuk kroku zní v Postava.DOPADY, takže tam musí noha opravdu dosednout: kousek před tím je ve vzduchu, hned potom na zemi.
func _dopady(pohyb: StringName) -> void:
	for n in 2:
		var vyska: Array[float] = []
		for posun: float in [-0.06, 0.02]:
			_nastav(pohyb, fposmod(Postava.DOPADY[n] + posun, _p.delka(pohyb)))
			var spodek := INF
			for bod in _ve_svete(_podrazky[n]): spodek = minf(spodek, bod.y)
			vyska.append(spodek)
		_over("%s: %s noha dopadne, když je krok slyšet" % [pohyb, ["levá", "pravá"][n]], vyska[0] > 0.02 and vyska[1] < NA_ZEMI, vyska)


## Sedání a lehání: uzel jede mezi stojem a kotvou stejně jako v Ovladani.
func _prechod(pohyb: StringName, misto: StringName, zpet: bool) -> void:
	var k: Dictionary = Mista.SEZNAM[misto].kotva
	var stoj := Mista.postaveni(misto, null, null)
	var trva := _p.delka(pohyb)
	_nohy(pohyb, func(cas: float) -> Transform3D:
		var posun := smoothstep(0.0, trva, trva - cas if zpet else cas)
		return Transform3D(Basis(Vector3.UP, stoj.uhel if k.has("tocna") else lerp_angle(stoj.uhel, k.uhel, posun)), (stoj.stoj as Vector3).lerp(k.bod, posun)))


func _over(co: String, plati: bool, hodnota: Variant = null) -> void:
	over("%s: %s" % [_p.kdo, co], plati, hodnota)
