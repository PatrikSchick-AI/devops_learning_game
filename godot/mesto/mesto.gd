extends Node3D
## Večerní Plzeň za oknem. Celé město se poskládá při startu z pevného semínka a svítí samo,
## na světlech v bytě nezávisí a dovnitř nesvítí.
##
## Kamera hry hledí dolů, takže by skutečný obzor nebyl v okně vidět. Krajina je proto zkosená:
## čím dál od okna, tím níž, svislice přitom zůstávají svislé jako rám okna.

const Stavitel := preload("res://mesto/stavitel.gd")
const LAMP_VYSKA := 5.6
const LAMP_ROZESTUP := 26.0

## Místo, odkud město vypadá správně: výchozí poloha kamery v bytě.
@export var oko := Vector3(2.86, 3.12, 3.2)
## Zmenšení města vůči skutečnosti. Menší číslo stačí s kratším dohledem kamery, ale zesiluje paralaxu.
@export_range(0.1, 1.0) var meritko := 0.5
## Zkosení krajiny; určuje, jak vysoko v okně leží obzor.
@export_range(0.0, 0.4) var sklon := 0.162
@export var semeno := 7
## Celková světlost města, kdyby výsledná expozice bytu vyšla jinak.
@export_range(0.1, 4.0) var jas := 1.0
## Směr katedrály jako podíl strana/vzdálenost: -0.07 je levý okraj okna, 0.25 pravý.
@export_range(-0.1, 0.3) var katedrala_smer := 0.203
@export var katedrala_vzdalenost := 1400.0
@export var material_domu: ShaderMaterial
@export var material_zeme: ShaderMaterial
@export var material_oblohy: ShaderMaterial
@export var material_lamp: ShaderMaterial
@export var material_aut: ShaderMaterial
@export var material_katedraly: ShaderMaterial
@export var material_vezi: ShaderMaterial

const VYSOKE_OD := 13	# od tohoto pořadí jsou v tabulce vysoké domy

var _zem := -24.0
var _ulice := Vector3(-4.0, 0.1, 6.5)
var _nahoda := RandomNumberGenerator.new()
var _varianty: Array[Dictionary] = []
var _drobnosti: Dictionary[StringName, ArrayMesh] = {}
var _davky: Dictionary[ArrayMesh, Array] = {}
var _obsazeno: Array[Vector3] = []	# x, vzdálenost, poloměr míst pro kostely
var _krajina: Node3D


func _ready() -> void:
	_nahoda.seed = semeno
	_krajina = Node3D.new()
	_krajina.name = "Krajina"
	add_child(_krajina)
	_krajina.global_transform = Transform3D(Basis(Vector3.RIGHT, Vector3.UP, Vector3(0, sklon, 1)) * Basis.from_scale(Vector3.ONE * meritko), oko)
	_nastav_materialy()
	_postav_oblohu()
	_postav_zem()
	_postav_veze()
	_priprav_domy()
	_postav_hlavni_ulici()
	_postav_ctvrte()
	_vysyp_davky()
	_postav_lampy_a_auta()


## Denní doba v hodinách (19.7 = 19:42). Řídí šero i to, kolik oken ještě svítí.
func nastav_cas(hodiny: float) -> void:
	var h := fposmod(hodiny, 24.0)
	RenderingServer.global_shader_parameter_set("noc", _krivka(h, [Vector2(0, 1), Vector2(4.5, 1), Vector2(6.5, 0.7), Vector2(8, 0.15), Vector2(9.5, 0), Vector2(15, 0), Vector2(17.5, 0.35), Vector2(19.7, 0.7), Vector2(22, 1), Vector2(24, 1)]))
	var podil := _krivka(h, [Vector2(0, 0.10), Vector2(2, 0.035), Vector2(4.5, 0.03), Vector2(6.3, 0.2), Vector2(8, 0.1), Vector2(15, 0.05), Vector2(18, 0.26), Vector2(19.7, 0.30), Vector2(21.5, 0.28), Vector2(24, 0.10)])
	for m in _vsechny_materialy():
		m.set_shader_parameter("rozsviceno", podil)


## Síla deště 0 až 1: provazy venku, mlha, mokré povrchy i kapky na skle.
func nastav_dest(sila: float) -> void:
	RenderingServer.global_shader_parameter_set("dest", clampf(sila, 0.0, 1.0))


func _krivka(x: float, body: Array[Vector2]) -> float:
	for i in body.size() - 1:
		if x <= body[i + 1].x:
			return remap(x, body[i].x, body[i + 1].x, body[i].y, body[i + 1].y)
	return body[-1].y


func _vsechny_materialy() -> Array[ShaderMaterial]:
	return [material_domu, material_zeme, material_oblohy, material_lamp, material_aut, material_katedraly, material_vezi]


func _nastav_materialy() -> void:
	for m in _vsechny_materialy():
		m.set_shader_parameter("oko", oko)
		m.set_shader_parameter("meritko", meritko)
		m.set_shader_parameter("sklon", sklon)
		m.set_shader_parameter("zem", _zem)
		m.set_shader_parameter("jas", jas)
		m.set_shader_parameter("ulice", _ulice)


func _pridej(jmeno: String, uzel: GeometryInstance3D, m: Material) -> void:
	uzel.name = jmeno
	uzel.material_override = m
	uzel.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	uzel.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	_krajina.add_child(uzel)


func _sit(jmeno: String, sit: Mesh, m: Material, kde := Transform3D.IDENTITY) -> void:
	var u := MeshInstance3D.new()
	u.mesh = sit
	u.transform = kde
	_pridej(jmeno, u, m)


## Terén: historické jádro je rovné, za ním se město zvedá do kopců, aby se obzor netvářil jako stůl.
func _vyska(x: float, d: float) -> float:
	var k := smoothstep(1300.0, 2500.0, d)
	return _zem + k * (58.0 + 16.0 * sin(x * 0.0042 + 0.8) + 5.0 * sin(x * 0.011 + d * 0.004))


func _postav_oblohu() -> void:
	var s := Stavitel.new()
	var d := 2700.0
	s.stena(Vector3(-d * 0.8, -d * 0.15, -d), Vector3(d * 1.0, -d * 0.15, -d), Vector3(d * 1.0, d * 0.7, -d), Vector3(-d * 0.8, d * 0.7, -d), 0.0)
	_sit("Obloha", s.hotovo(), material_oblohy)


func _postav_zem() -> void:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var rad := 46
	var sloupcu := 36
	for j in rad + 1:
		var d := 25.0 * pow(2650.0 / 25.0, float(j) / rad)
		for i in sloupcu + 1:
			var x := d * lerpf(-0.75, 0.95, float(i) / sloupcu) + lerpf(-60.0, 60.0, float(i) / sloupcu)
			st.set_normal(Vector3.UP)
			st.add_vertex(Vector3(x, _vyska(x, d), -d))
	for j in rad:
		for i in sloupcu:
			var a := j * (sloupcu + 1) + i
			var b := a + sloupcu + 1
			for k: int in [a, b, a + 1, a + 1, b, b + 1]:
				st.add_index(k)
	_sit("Zem", st.commit(), material_zeme)


func _postav_veze() -> void:
	var d := katedrala_vzdalenost
	var x := katedrala_smer * d
	var pata := _vyska(x, d) + 13.0	# katedrála stojí na mírném návrší, aby ji domy nezakryly po okna
	var s := Stavitel.new()
	s.katedrala()
	material_katedraly.set_shader_parameter("pata", pata)
	_sit("Katedrala", s.hotovo(), material_katedraly, Transform3D(Basis(Vector3.UP, deg_to_rad(-17.0)), Vector3(x, pata, -d)))
	_obsazeno.append(Vector3(x - 32.0, d, 62.0))

	# Menší věže rozbíjejí obzor; jsou skoro neosvětlené, ať nekonkurují katedrále.
	var cib := Stavitel.new()
	cib.cibulova_vez(3.6, 31.0)
	cib.lod(Vector3(-32.0, 0, -7.0), Vector3(-3.6, 14.0, 7.0), 22.0)
	_vez("VezCibulova", cib, 0.034, 640.0, 0.35, 26.0)
	var jehla := Stavitel.new()
	jehla.jehlova_vez(2.7, 27.0, 21.0)
	jehla.lod(Vector3(2.7, 0, -6.0), Vector3(29.0, 13.0, 6.0), 21.0)
	_vez("VezJehlova", jehla, 0.132, 430.0, -0.25, 22.0)
	var syn := Stavitel.new()
	syn.cibulova_vez(4.4, 34.0)
	_vez("SynagogaLeva", syn, -0.049, 1010.0, 0.1, 14.0)
	_vez("SynagogaPrava", syn, -0.034, 1010.0, 0.1, 14.0)
	var daleka := Stavitel.new()
	daleka.jehlova_vez(3.4, 34.0, 30.0)
	_vez("VezDaleka", daleka, 0.247, 1120.0, 0.4, 14.0)


func _vez(jmeno: String, s: Stavitel, smer: float, d: float, natoceni: float, misto: float) -> void:
	var x := smer * d
	_sit(jmeno, s.hotovo(), material_vezi, Transform3D(Basis(Vector3.UP, natoceni), Vector3(x, _vyska(x, d), -d)))
	_obsazeno.append(Vector3(x, d, misto))


func _priprav_domy() -> void:
	# šířka, hloubka, výška okapu, hřeben, tvar střechy
	var tab := [
		[13.0, 12.0, 14.6, 21.2, 0], [16.5, 12.5, 15.2, 22.4, 0], [10.5, 11.5, 13.0, 19.4, 0], [18.5, 13.0, 14.2, 21.6, 0],
		[14.0, 13.0, 16.2, 22.6, 3], [17.0, 13.0, 15.0, 21.8, 3], [9.0, 12.0, 11.6, 19.6, 2], [10.0, 13.0, 13.4, 22.0, 2],
		[15.0, 12.0, 15.6, 22.0, 1], [13.0, 13.0, 14.0, 20.2, 1], [12.0, 12.0, 11.2, 17.6, 0], [21.0, 13.5, 16.0, 22.8, 1],
		[17.0, 13.0, 15.2, 20.6, 5],
		# Vyšší činžáky pro střední pásmo: horní patra se svítícími okny vyčnívají nad okolní střechy.
		[17.0, 13.0, 21.6, 25.2, 0], [22.0, 13.0, 22.8, 27.0, 3],
	]
	for r: Array in tab:
		var s := Stavitel.new()
		s.dum(r[0], r[1], r[2], r[3], r[4])
		_varianty.append({sit = s.hotovo(), s = r[0], h = r[1], okap = r[2], hreben = r[3], tvar = r[4]})
	var dvorni := Stavitel.new()
	dvorni.dum(9.0, 7.0, 6.5, 10.0, 4)
	_drobnosti[&"dvur"] = dvorni.hotovo()
	var popis := {
		&"komin1": func(s: Stavitel) -> void: s.komin(0.62, 1.25, 1.7, 1),
		&"komin2": func(s: Stavitel) -> void: s.komin(1.5, 0.62, 1.9, 3),
		&"komin3": func(s: Stavitel) -> void: s.komin(0.72, 0.72, 2.5, 1),
		&"vikyr1": func(s: Stavitel) -> void: s.vikyr(1.45, 1.55, 1.7, false),
		&"vikyr2": func(s: Stavitel) -> void: s.vikyr(2.3, 1.35, 1.9, true),
		&"okno": func(s: Stavitel) -> void: s.stresni_okno(),
		&"antena": func(s: Stavitel) -> void: s.antena(2.7),
	}
	for k: StringName in popis:
		var s := Stavitel.new()
		popis[k].call(s)
		_drobnosti[k] = s.hotovo()


func _do_davky(sit: ArrayMesh, t: Transform3D, data: Color) -> void:
	if not _davky.has(sit):
		_davky[sit] = [[], []]
	_davky[sit][0].append(t)
	_davky[sit][1].append(data)


## Postaví dům se středem v `kde` (x, vzdálenost) a průčelím do směru `celo`; přidá mu komíny, vikýře a okna.
func _postav_dum(v: Dictionary, kde: Vector2, celo: Vector3, usporne := false) -> void:
	for o in _obsazeno:
		if Vector2(o.x, o.y).distance_to(kde) < o.z:
			return
	var y := _vyska(kde.x, kde.y) + _nahoda.randf_range(-1.1, 0.9)
	# Nejbližší domy leží pod parapetem: klesnou tak, aby nezacláněly výhledu.
	if kde.y < 128.0:
		y = minf(y, -0.108 * kde.y - 1.0 - float(v.hreben))
	var z := celo.normalized()
	var b := Basis(Vector3.UP.cross(z), Vector3.UP, z)
	var t := Transform3D(b, Vector3(kde.x, y, -kde.y))
	var sem := _nahoda.randf()
	var data := Color(sem, _nahoda.randf(), _nahoda.randf(), _nahoda.randf_range(0.45, 1.5) * (1.0 if kde.y < 270.0 else (1.3 if kde.y < 1140.0 else 0.75)))
	_do_davky(v.sit, t, data)
	if v.tvar == 2:
		if _nahoda.randf() < 0.8:
			_drobnost(&"komin1", t, Vector3(float(v.s) * 0.2, float(v.hreben) - 1.6, -2.5), data)
		return
	var pul := float(v.h) * 0.5
	var stoupani := (float(v.hreben) - float(v.okap)) / pul
	var kraj := float(v.s) * 0.5
	var komin: Array[StringName] = [&"komin1", &"komin2", &"komin3"]
	var pocet := 1 if usporne else _nahoda.randi_range(2, 4)
	for i in pocet:
		var x := _nahoda.randf_range(-kraj + 1.0, kraj - 1.0) if v.tvar != 1 and v.tvar != 5 else _nahoda.randf_range(-3.2, 3.2)
		var zz := _nahoda.randf_range(-1.6, 1.3)
		_drobnost(komin[_nahoda.randi() % 3], t, Vector3(x, float(v.hreben) - absf(zz) * stoupani * 0.6, zz), data)
	if usporne:
		# V dálce stačí pár světel ve střeše, aby bylo znát, že se tam bydlí.
		if v.tvar != 2 and _nahoda.randf() < 0.45:
			var fu := 0.24
			_drobnost(&"vikyr2", t, Vector3(_nahoda.randf_range(-2.5, 2.5), float(v.okap) + (float(v.hreben) - float(v.okap)) * fu, pul * (1.0 - fu) + 0.1), data)
		return
	if v.tvar == 0 or v.tvar == 3:
		var los := _nahoda.randf()
		var kolik := int(float(v.s) / 4.2)
		if los < 0.62:
			var druh: StringName = &"vikyr1" if _nahoda.randf() < 0.65 or v.tvar == 3 else &"vikyr2"
			var f := 0.24 if v.tvar == 0 else 0.10
			for i in kolik:
				if _nahoda.randf() < 0.2:
					continue
				var x := (float(i) + 0.5) / kolik * float(v.s) - kraj
				var p := Vector3(x, float(v.okap) + (float(v.hreben) - float(v.okap)) * f, pul * (1.0 - f) + 0.1)
				if v.tvar == 3:
					p = Vector3(x, float(v.okap) + 0.75, pul - 0.35)
				var dat := data
				dat.r = fposmod(sem + 0.137 * (i + 1), 1.0)
				_drobnost(druh, t, p, dat)
		elif v.tvar == 0:
			for i in _nahoda.randi_range(1, 4):
				var f := _nahoda.randf_range(0.3, 0.62)
				var p := Vector3(_nahoda.randf_range(-kraj + 1.2, kraj - 1.2), float(v.okap) + (float(v.hreben) - float(v.okap)) * f, pul * (1.0 - f))
				var dat := data
				dat.r = _nahoda.randf()
				_do_davky(_drobnosti[&"okno"], t * Transform3D(Basis(Vector3.RIGHT, atan(stoupani)), p), dat)
	elif v.tvar == 1 or v.tvar == 5:
		# Nárožní dům ukazuje oknu bok, proto má vikýře na třech stranách valby.
		var k := minf(pul, kraj * 0.85)
		var f := 0.2
		var yy := float(v.okap) + (float(v.hreben) - float(v.okap)) * f
		var mista: Array[Transform3D] = [Transform3D(Basis(Vector3.UP, PI / 2.0), Vector3(kraj - k * f + 0.1, yy, 0)), Transform3D(Basis(Vector3.UP, -PI / 2.0), Vector3(-kraj + k * f - 0.1, yy, 0))]
		for x: float in [-3.0, 0.0, 3.0]:
			if absf(x) < kraj - k * 0.45:
				mista.append(Transform3D(Basis.IDENTITY, Vector3(x, yy, pul * (1.0 - f) + 0.1)))
		for i in mista.size():
			if _nahoda.randf() < 0.25:
				continue
			var dat := data
			dat.r = fposmod(sem + 0.171 * (i + 1), 1.0)
			_do_davky(_drobnosti[&"vikyr1"], t * mista[i], dat)
	if _nahoda.randf() < 0.4:
		_drobnost(&"antena", t, Vector3(_nahoda.randf_range(-kraj * 0.6, kraj * 0.6), float(v.hreben), 0), data, _nahoda.randf() * TAU)


func _drobnost(jmeno: StringName, t: Transform3D, p: Vector3, data: Color, natoceni := 0.0) -> void:
	_do_davky(_drobnosti[jmeno], t * Transform3D(Basis(Vector3.UP, natoceni), p), data)


func _nahodny_dum(narozni: bool) -> Dictionary:
	if narozni:
		return _varianty[[8, 9, 11, 12][_nahoda.randi() % 4]]
	return _varianty[_nahoda.randi() % VYSOKE_OD]


## Dvě řady domů podél ulice, která míří od okna do dálky, aby byla vidět mokrá dlažba, lampy a auta.
func _postav_hlavni_ulici() -> void:
	var vpravo := Vector3(1, 0, _ulice.y).normalized()
	for strana: float in [-1.0, 1.0]:
		var d := 150.0 if strana < 0 else 171.0
		var prvni := true
		while d < 990.0:
			var v := _nahodny_dum(prvni)
			if prvni and strana < 0:
				v = _varianty[12]	# roh s věžičkou drží levou stranu výhledu
			prvni = false
			d += float(v.s) * 0.5
			var t := strana * (_ulice.z + float(v.h) * 0.5)
			var osa := _ulice.x + _ulice.y * d
			_postav_dum(v, Vector2(osa + t * vpravo.x, d - t * vpravo.z), vpravo * -strana)
			d += float(v.s) * 0.5 + 0.05
			if _nahoda.randf() < 0.12:
				d += 9.0	# ústí příčné ulice


## Bloky domů kolem dvorů. Každé pásmo má jiné natočení, jako když na jádro navazují předměstí.
func _postav_ctvrte() -> void:
	_pasmo(34.0, 262.0, -8.0, Vector2(64.0, 47.0), 11.0, Vector2(-0.75, 0.95), 60.0, false)
	_pasmo(276.0, 640.0, 12.0, Vector2(72.0, 50.0), 11.0, Vector2(-0.45, 0.62), 0.0, false)
	_pasmo(655.0, 1130.0, -21.0, Vector2(80.0, 56.0), 13.0, Vector2(-0.35, 0.52), 0.0, true)
	_pasmo(1150.0, 2250.0, 30.0, Vector2(92.0, 62.0), 22.0, Vector2(-0.24, 0.40), 0.0, true)


func _pasmo(od: float, do: float, uhel: float, blok: Vector2, sirka_ulice: float, klin: Vector2, rozsireni: float, usporne: bool) -> void:
	var osa := Vector2.from_angle(deg_to_rad(uhel))
	var kolmo := osa.orthogonal()
	var stred := Vector2((klin.x + klin.y) * 0.5 * (od + do) * 0.5, (od + do) * 0.5)
	var roz := blok + Vector2.ONE * sirka_ulice
	var ni := int((do * (klin.y - klin.x) + 2.0 * rozsireni) / roz.x * 0.75) + 2
	var nj := int((do - od) / roz.y) + 2
	for i in range(-ni, ni + 1):
		for j in range(-nj, nj + 1):
			var c := stred + osa * (i * roz.x + (_nahoda.randf() - 0.5) * 3.0) + kolmo * (j * roz.y + (_nahoda.randf() - 0.5) * 3.0)
			_blok(c, osa, kolmo, blok, Vector2(od, do), klin, rozsireni, usporne)


func _blok(c: Vector2, osa: Vector2, kolmo: Vector2, blok: Vector2, meze: Vector2, klin: Vector2, rozsireni: float, usporne: bool) -> void:
	if c.y < meze.x - blok.x or c.y > meze.y + blok.x or c.x < klin.x * c.y - rozsireni - blok.x or c.x > klin.y * c.y + rozsireni + blok.x:
		return
	for strana in 4:
		var podel := osa if strana % 2 == 0 else kolmo
		var ven := (kolmo if strana % 2 == 0 else osa) * (1.0 if strana < 2 else -1.0)
		var delka := blok.x if strana % 2 == 0 else blok.y - 25.0
		var okraj := (blok.y if strana % 2 == 0 else blok.x) * 0.5
		var s := -delka * 0.5
		var prvni := strana % 2 == 0
		while s < delka * 0.5 - 4.0:
			var v := _nahodny_dum(prvni)
			var zbyva := delka * 0.5 - s
			# Dům musí do bloku padnout; když se nevejde, zkusí se nejužší.
			if float(v.s) > zbyva + 3.0:
				v = _varianty[6]
			prvni = false
			var p := c + podel * (s + float(v.s) * 0.5) + ven * (okraj - 6.5)
			# Vysoké domy stojí hlavně čelem k nám, ať jsou jejich okna vidět.
			if meze.x > 270.0 and absf(p.x / p.y - katedrala_smer + 0.02) > 0.055 and _nahoda.randf() < (0.30 if ven.y < -0.7 else 0.05):
				v = _varianty[VYSOKE_OD + _nahoda.randi() % 2]
			p = c + podel * (s + float(v.s) * 0.5) + ven * (okraj - float(v.h) * 0.5)
			s += float(v.s) + 0.05
			if _lze_stavet(p, meze, klin, rozsireni):
				_postav_dum(v, p, Vector3(ven.x, 0, -ven.y), usporne)
	if not usporne:
		for i in 2:
			var p := c + osa * _nahoda.randf_range(-14.0, 14.0) + kolmo * _nahoda.randf_range(-6.0, 6.0)
			if _lze_stavet(p, meze, klin, rozsireni):
				_do_davky(_drobnosti[&"dvur"], Transform3D(Basis(Vector3.UP, osa.angle() + PI * 0.5 * i), Vector3(p.x, _vyska(p.x, p.y) - (12.0 if p.y < 128.0 else 0.0), -p.y)), Color(_nahoda.randf(), _nahoda.randf(), _nahoda.randf(), 0.8))


func _lze_stavet(p: Vector2, meze: Vector2, klin: Vector2, rozsireni: float) -> bool:
	if p.y < meze.x or p.y > meze.y or p.x < klin.x * p.y - rozsireni or p.x > klin.y * p.y + rozsireni:
		return false
	var od_osy := absf(p.x - _ulice.x - _ulice.y * p.y)
	return p.y < 128.0 or p.y > 1000.0 or od_osy > _ulice.z + 21.0


func _vysyp_davky() -> void:
	var domy := 0
	for sit: ArrayMesh in _davky:
		var polohy: Array = _davky[sit][0]
		var data: Array = _davky[sit][1]
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.use_custom_data = true
		mm.mesh = sit
		mm.instance_count = polohy.size()
		for i in polohy.size():
			mm.set_instance_transform(i, polohy[i])
			mm.set_instance_custom_data(i, data[i])
		var u := MultiMeshInstance3D.new()
		u.multimesh = mm
		_pridej("Davka%d" % domy, u, material_domu)
		domy += 1
	_davky.clear()


func _postav_lampy_a_auta() -> void:
	var s := Stavitel.new()
	s.lampa(LAMP_VYSKA)
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_custom_data = true
	mm.mesh = s.hotovo()
	var od := int(128.0 / LAMP_ROZESTUP)
	var do := int(1000.0 / LAMP_ROZESTUP)
	mm.instance_count = (do - od) * 2
	for i in (do - od) * 2:
		var strana := 1.0 if i % 2 == 0 else -1.0
		var d := (od + floorf(i / 2.0) + 0.5) * LAMP_ROZESTUP
		mm.set_instance_transform(i, Transform3D(Basis.IDENTITY, Vector3(_ulice.x + _ulice.y * d + strana * (_ulice.z - 1.4), _zem, -d)))
	var u := MultiMeshInstance3D.new()
	u.multimesh = mm
	_pridej("Lampy", u, material_lamp)

	var a := Stavitel.new()
	a.auto()
	var ma := MultiMesh.new()
	ma.transform_format = MultiMesh.TRANSFORM_3D
	ma.use_custom_data = true
	ma.mesh = a.hotovo()
	ma.instance_count = 24
	for i in 24:
		ma.set_instance_transform(i, Transform3D.IDENTITY)
		ma.set_instance_custom_data(i, Color(float(i % 12), 1.0 if i < 12 else -1.0, 0, 0))
	# Auta posouvá shader, obal pro ořezávání proto musí zahrnout celou ulici.
	ma.custom_aabb = AABB(Vector3(-20, -30, -1100), Vector3(160, 20, 1100))
	var ua := MultiMeshInstance3D.new()
	ua.multimesh = ma
	_pridej("Auta", ua, material_aut)
