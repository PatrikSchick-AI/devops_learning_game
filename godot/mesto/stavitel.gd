extends RefCounted
## Skládá sítě domů, střešních drobností a věží z ploch. Rozměry jsou v metrech, průčelí míří k +z.
## Druh povrchu jde do barvy vrcholu, metry po stěně do UV; okna, tašky a špínu z nich počítá shader.

const ZED := 0.0
const STIT := 0.1
const TASKY := 0.2
const RIMSA := 0.3
const CIHLA := 0.4
const PLECH := 0.5
const OKNO := 0.6

# Značky pro shader kostela.
const K_KAMEN := 0.0
const K_STRECHA := 0.2
const K_OKNO := 0.4
const K_ZLATO := 0.6
const K_PLECH := 0.8

var _body := PackedVector3Array()
var _normaly := PackedVector3Array()
var _uv := PackedVector2Array()
var _uv2 := PackedVector2Array()
var _barvy := PackedColorArray()
var _indexy := PackedInt32Array()


## Rohy jdou proti směru hodin při pohledu zepředu: vlevo dole, vpravo dole, vpravo nahoře, vlevo nahoře.
func ctyruhelnik(a: Vector3, b: Vector3, c: Vector3, d: Vector3, druh: float, uv: Array[Vector2], uv2 := Vector2.ZERO, stin := 1.0) -> void:
	var n := (b - a).cross(c - a)
	if n.length_squared() < 1e-9:
		n = (c - a).cross(d - a)
	n = n.normalized()
	var z := _body.size()
	_body.append_array([a, b, c, d])
	for i in 4:
		_normaly.append(n)
		_uv.append(uv[i])
		_uv2.append(uv2)
		_barvy.append(Color(druh, stin, 0.0, 1.0))
	_indexy.append_array([z, z + 2, z + 1, z, z + 3, z + 2])


func trojuhelnik(a: Vector3, b: Vector3, c: Vector3, druh: float, uv: Array[Vector2], uv2 := Vector2.ZERO, stin := 1.0) -> void:
	var n := (b - a).cross(c - a).normalized()
	var z := _body.size()
	_body.append_array([a, b, c])
	for i in 3:
		_normaly.append(n)
		_uv.append(uv[i])
		_uv2.append(uv2)
		_barvy.append(Color(druh, stin, 0.0, 1.0))
	_indexy.append_array([z, z + 2, z + 1])


## Stěna s UV v metrech; `od` posouvá začátek UV, aby na sebe plochy navazovaly.
func stena(a: Vector3, b: Vector3, c: Vector3, d: Vector3, druh: float, uv2 := Vector2.ZERO, stin := 1.0, od := Vector2.ZERO) -> void:
	var osa := (b - a).normalized()
	var nahoru := ((d - a) - osa * (d - a).dot(osa)).normalized()
	var uv: Array[Vector2] = []
	for p: Vector3 in [a, b, c, d]:
		uv.append(od + Vector2((p - a).dot(osa), (p - a).dot(nahoru)))
	ctyruhelnik(a, b, c, d, druh, uv, uv2, stin)


func stena3(a: Vector3, b: Vector3, c: Vector3, druh: float, stin := 1.0, od := Vector2.ZERO) -> void:
	var osa := (b - a).normalized()
	var nahoru := ((c - a) - osa * (c - a).dot(osa)).normalized()
	var uv: Array[Vector2] = []
	for p: Vector3 in [a, b, c]:
		uv.append(od + Vector2((p - a).dot(osa), (p - a).dot(nahoru)))
	trojuhelnik(a, b, c, druh, uv, Vector2.ZERO, stin)


func kvadr(m: Vector3, v: Vector3, druh: float, stin := 1.0, dno := false) -> void:
	var p := func(x: float, y: float, z: float) -> Vector3: return Vector3(lerpf(m.x, v.x, x), lerpf(m.y, v.y, y), lerpf(m.z, v.z, z))
	stena(p.call(0, 0, 1), p.call(1, 0, 1), p.call(1, 1, 1), p.call(0, 1, 1), druh, Vector2.ZERO, stin)
	stena(p.call(1, 0, 0), p.call(0, 0, 0), p.call(0, 1, 0), p.call(1, 1, 0), druh, Vector2.ZERO, stin)
	stena(p.call(1, 0, 1), p.call(1, 0, 0), p.call(1, 1, 0), p.call(1, 1, 1), druh, Vector2.ZERO, stin)
	stena(p.call(0, 0, 0), p.call(0, 0, 1), p.call(0, 1, 1), p.call(0, 1, 0), druh, Vector2.ZERO, stin)
	stena(p.call(0, 1, 1), p.call(1, 1, 1), p.call(1, 1, 0), p.call(0, 1, 0), druh, Vector2.ZERO, stin)
	if dno:
		stena(p.call(0, 0, 0), p.call(1, 0, 0), p.call(1, 0, 1), p.call(0, 0, 1), druh, Vector2.ZERO, stin * 0.5)


## Mnohoboký plášť mezi dvěma poloměry; na věže, báně a komínové nástavce.
func plast(stred: Vector3, r0: float, r1: float, y0: float, y1: float, boku: int, druh: float, natoceni := 0.0, stin := 1.0) -> void:
	for i in boku:
		var a0 := natoceni + TAU * i / boku
		var a1 := natoceni + TAU * (i + 1) / boku
		var s0 := Vector3(sin(a0), 0, cos(a0))
		var s1 := Vector3(sin(a1), 0, cos(a1))
		var a := stred + s0 * r0 + Vector3.UP * y0
		var b := stred + s1 * r0 + Vector3.UP * y0
		var c := stred + s1 * r1 + Vector3.UP * y1
		var d := stred + s0 * r1 + Vector3.UP * y1
		if r1 < 0.01:
			stena3(a, b, c, druh, stin, Vector2(0, y0))
		elif r0 < 0.01:
			stena3(a, c, d, druh, stin, Vector2(0, y0))
		else:
			stena(a, b, c, d, druh, Vector2.ZERO, stin, Vector2(0, y0))


func hotovo() -> ArrayMesh:
	var pole := []
	pole.resize(Mesh.ARRAY_MAX)
	pole[Mesh.ARRAY_VERTEX] = _body
	pole[Mesh.ARRAY_NORMAL] = _normaly
	pole[Mesh.ARRAY_TEX_UV] = _uv
	pole[Mesh.ARRAY_TEX_UV2] = _uv2
	pole[Mesh.ARRAY_COLOR] = _barvy
	pole[Mesh.ARRAY_INDEX] = _indexy
	var sit := ArrayMesh.new()
	sit.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, pole)
	return sit


# --- domy ---------------------------------------------------------------------------------------

## Dům v řadě. tvar: 0 sedlová střecha podél ulice, 1 valba, 2 štít do ulice, 3 mansarda, 4 nízký dvorní trakt,
## 5 valba s nárožní věžičkou.
func dum(s: float, h: float, okap: float, hreben: float, tvar: int) -> void:
	var x := s * 0.5
	var z := h * 0.5
	var rozmer := Vector2(s, okap)
	stena(Vector3(-x, 0, z), Vector3(x, 0, z), Vector3(x, okap, z), Vector3(-x, okap, z), ZED, rozmer)
	stena(Vector3(x, 0, -z), Vector3(-x, 0, -z), Vector3(-x, okap, -z), Vector3(x, okap, -z), ZED, rozmer, 0.8)
	var bok := ZED if tvar == 1 or tvar == 5 else STIT
	stena(Vector3(x, 0, z), Vector3(x, 0, -z), Vector3(x, okap, -z), Vector3(x, okap, z), bok, Vector2(h, okap), 0.85)
	stena(Vector3(-x, 0, -z), Vector3(-x, 0, z), Vector3(-x, okap, z), Vector3(-x, okap, -z), bok, Vector2(h, okap), 0.85)
	var pr := 0.42	# přesah střechy
	var kol := okap - pr * (hreben - okap) / z
	# Hlavní římsa a okapový žlab.
	if tvar != 2:
		kvadr(Vector3(-x, okap - 0.75, z), Vector3(x, okap - 0.12, z + 0.28), RIMSA)
		kvadr(Vector3(-x, kol - 0.10, z + pr - 0.10), Vector3(x, kol + 0.07, z + pr + 0.08), PLECH, 0.9)
	match tvar:
		0, 4:
			stena(Vector3(-x, kol, z + pr), Vector3(x, kol, z + pr), Vector3(x, hreben, 0), Vector3(-x, hreben, 0), TASKY)
			stena(Vector3(x, kol, -z - pr), Vector3(-x, kol, -z - pr), Vector3(-x, hreben, 0), Vector3(x, hreben, 0), TASKY)
			stena3(Vector3(x, okap, z), Vector3(x, okap, -z), Vector3(x, hreben, 0), STIT)
			stena3(Vector3(-x, okap, -z), Vector3(-x, okap, z), Vector3(-x, hreben, 0), STIT)
			for strana: float in [-1.0, 1.0]:
				_bocni_okno(Vector3(strana * (x + 0.02), okap + 0.9, 1.3), strana)
				_bocni_okno(Vector3(strana * (x + 0.02), okap + 0.9, -1.3), strana)
				_bocni_okno(Vector3(strana * (x + 0.02), okap - 3.4, 2.6), strana)
			if tvar == 0:
				# Požární zeď vystupuje nad krytinu, dělí řadu domů a dává siluetě zuby.
				for strana: float in [-1.0, 1.0]:
					_pozarni_zed(strana * (x - 0.17), z, okap, hreben)
				kvadr(Vector3(-x, hreben - 0.08, -0.16), Vector3(x, hreben + 0.10, 0.16), TASKY, 1.15)
		1, 5:
			if tvar == 5:
				for strana: float in [-1.0, 1.0]:
					_vezicka(Vector3(strana * (x - 0.6), 0, z - 0.6), okap)
			var k := minf(z, x * 0.85)
			var l := x - k
			var p := pr
			var a := Vector3(-x - p, kol, z + p)
			var b := Vector3(x + p, kol, z + p)
			var c := Vector3(x + p, kol, -z - p)
			var d := Vector3(-x - p, kol, -z - p)
			var e := Vector3(-l, hreben, 0)
			var f := Vector3(l, hreben, 0)
			stena(a, b, f, e, TASKY)
			stena(c, d, e, f, TASKY)
			stena3(b, c, f, TASKY)
			stena3(d, a, e, TASKY)
			kvadr(Vector3(x, okap - 0.75, -z), Vector3(x + 0.28, okap - 0.12, z), RIMSA)
			kvadr(Vector3(-x - 0.28, okap - 0.75, -z), Vector3(-x, okap - 0.12, z), RIMSA)
			for hrana: Array in [[a, e], [d, e], [b, f], [c, f], [e, f]]:
				_hreben(hrana[0], hrana[1])
			for q: Vector3 in [e, f]:
				kvadr(q + Vector3(-0.05, 0, -0.05), q + Vector3(0.05, 1.6, 0.05), PLECH)
		2:
			var hz := -z
			stena(Vector3(x + pr, okap - 0.35, z - 0.3), Vector3(x + pr, okap - 0.35, hz), Vector3(0, hreben, hz), Vector3(0, hreben, z - 0.3), TASKY)
			stena(Vector3(-x - pr, okap - 0.35, hz), Vector3(-x - pr, okap - 0.35, z - 0.3), Vector3(0, hreben, z - 0.3), Vector3(0, hreben, hz), TASKY)
			stena3(Vector3(x, okap, hz), Vector3(-x, okap, hz), Vector3(0, hreben, hz), STIT)
			_stupnovity_stit(x, z, okap, hreben)
		3:
			var y1 := okap + (hreben - okap) * 0.68
			var z1 := z * 0.62
			stena(Vector3(-x, okap - 0.1, z + 0.2), Vector3(x, okap - 0.1, z + 0.2), Vector3(x, y1, z1), Vector3(-x, y1, z1), TASKY)
			stena(Vector3(-x, y1, z1 + 0.12), Vector3(x, y1, z1 + 0.12), Vector3(x, hreben, 0), Vector3(-x, hreben, 0), TASKY)
			stena(Vector3(x, okap - 0.1, -z - 0.2), Vector3(-x, okap - 0.1, -z - 0.2), Vector3(-x, y1, -z1), Vector3(x, y1, -z1), TASKY)
			stena(Vector3(x, y1, -z1), Vector3(-x, y1, -z1), Vector3(-x, hreben, 0), Vector3(x, hreben, 0), TASKY)
			for strana: float in [-1.0, 1.0]:
				var q := strana * x
				if strana > 0:
					stena(Vector3(q, okap, z), Vector3(q, okap, -z), Vector3(q, y1, -z1), Vector3(q, y1, z1), STIT)
					stena3(Vector3(q, y1, z1), Vector3(q, y1, -z1), Vector3(q, hreben, 0), STIT)
				else:
					stena(Vector3(q, okap, -z), Vector3(q, okap, z), Vector3(q, y1, z1), Vector3(q, y1, -z1), STIT)
					stena3(Vector3(q, y1, -z1), Vector3(q, y1, z1), Vector3(q, hreben, 0), STIT)


## Hřebenáče: úzký hranol po hraně střechy, který v dešti chytá světlo oblohy.
func _hreben(a: Vector3, b: Vector3) -> void:
	var osa := (b - a).normalized()
	var bok := osa.cross(Vector3.UP).normalized() * 0.17
	var h := Vector3(0, 0.14, 0)
	stena(a - bok, b - bok, b + h, a + h, CIHLA)
	stena(b + bok, a + bok, a + h, b + h, CIHLA)


func _vezicka(p: Vector3, okap: float) -> void:
	plast(p, 0.5, 1.75, okap - 9.5, okap - 7.6, 8, RIMSA, PI / 8.0, 0.8)
	plast(p, 1.75, 1.75, okap - 7.6, okap + 2.2, 8, STIT, PI / 8.0, 1.2)
	plast(p, 1.95, 2.05, okap + 1.8, okap + 2.3, 8, RIMSA, PI / 8.0)
	for q in 4:
		var smer := Vector3(sin(q * PI / 2.0), 0, cos(q * PI / 2.0))
		var vpravo := Vector3(smer.z, 0, -smer.x)
		for y: float in [okap - 6.4, okap - 2.9, okap + 0.2]:
			var s := p + smer * 1.66 + Vector3(0, y, 0)
			var v := Vector2(0.85, 1.7 if y < okap else 1.2)
			var uv: Array[Vector2] = [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]
			ctyruhelnik(s - vpravo * v.x * 0.5, s + vpravo * v.x * 0.5, s + vpravo * v.x * 0.5 + Vector3.UP * v.y, s - vpravo * v.x * 0.5 + Vector3.UP * v.y, OKNO, uv, v + Vector2(0, 0.01 * (y - okap)))
	var obrys: Array[Vector2] = [Vector2(2.05, 2.3), Vector2(1.75, 3.1), Vector2(1.15, 4.6), Vector2(0.55, 6.3), Vector2(0.12, 8.0), Vector2(0.0, 9.6)]
	for i in obrys.size() - 1:
		plast(p, obrys[i].x, obrys[i + 1].x, okap + obrys[i].y, okap + obrys[i + 1].y, 8, PLECH, PI / 8.0)


func _pozarni_zed(x: float, z: float, okap: float, hreben: float) -> void:
	var t := 0.14
	var v := 0.34
	for strana: float in [-1.0, 1.0]:
		var a := Vector3(x - t, okap + 0.05, strana * (z + 0.3))
		var b := Vector3(x + t, okap + 0.05, strana * (z + 0.3))
		var c := Vector3(x + t, hreben, 0)
		var d := Vector3(x - t, hreben, 0)
		var h := Vector3(0, v, 0)
		if strana > 0:
			stena(a + h, b + h, c + h, d + h, CIHLA, Vector2.ZERO, 0.8)
			stena(a, b, b + h, a + h, STIT)
		else:
			stena(b + h, a + h, d + h, c + h, CIHLA, Vector2.ZERO, 0.8)
		var ven: Array[Vector3] = [b, c, c + h, b + h]
		var dov: Array[Vector3] = [d, a, a + h, d + h]
		if strana < 0:
			ven = [c, b, b + h, c + h]
			dov = [a, d, d + h, a + h]
		stena(ven[0], ven[1], ven[2], ven[3], STIT)
		stena(dov[0], dov[1], dov[2], dov[3], STIT)


func _stupnovity_stit(x: float, z: float, okap: float, hreben: float) -> void:
	# Štít městského domu: ustupující stupně s drobnou římsou a okny do půdy.
	var kroku := 4
	var vyska := (hreben + 0.9 - okap) / kroku
	for i in kroku:
		var s := x * (1.0 - float(i) / kroku)
		var y := okap + vyska * i
		kvadr(Vector3(-s, y, z - 0.35), Vector3(s, y + vyska, z), STIT, 1.1)
		kvadr(Vector3(-s - 0.08, y + vyska - 0.18, z - 0.40), Vector3(s + 0.08, y + vyska, z + 0.10), RIMSA)
	for i in 2:
		samostatne_okno(Vector3((i - 0.5) * x * 0.62, okap + vyska * 0.45, z + 0.02), Vector2(0.95, 1.4))
	samostatne_okno(Vector3(0, okap + vyska * 1.65, z + 0.02), Vector2(0.8, 1.1))


## Malé okno ve štítové zdi; `strana` je +1 pro pravý bok, -1 pro levý.
func _bocni_okno(p: Vector3, strana: float) -> void:
	var o := Vector3(0, 0, -0.45 * strana)
	var y := Vector3(0, 1.3, 0)
	var uv: Array[Vector2] = [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]
	ctyruhelnik(p - o, p + o, p + o + y, p - o + y, OKNO, uv, Vector2(0.9, 1.3 + p.y * 0.003 + p.z * 0.02))


## Okno ve svislé ploše čelem k +z; `p` je střed spodní hrany.
func samostatne_okno(p: Vector3, v: Vector2) -> void:
	var x := Vector3(v.x * 0.5, 0, 0)
	var y := Vector3(0, v.y, 0)
	var uv: Array[Vector2] = [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]
	ctyruhelnik(p - x, p + x, p + x + y, p - x + y, OKNO, uv, v)


# --- drobnosti na střechách ---------------------------------------------------------------------

func komin(s: float, h: float, v: float, nastavcu: int) -> void:
	kvadr(Vector3(-s * 0.5, -2.5, -h * 0.5), Vector3(s * 0.5, v, h * 0.5), CIHLA)
	kvadr(Vector3(-s * 0.5 - 0.10, v - 0.42, -h * 0.5 - 0.10), Vector3(s * 0.5 + 0.10, v - 0.22, h * 0.5 + 0.10), CIHLA, 1.0, true)
	kvadr(Vector3(-s * 0.5 - 0.14, v, -h * 0.5 - 0.14), Vector3(s * 0.5 + 0.14, v + 0.14, h * 0.5 + 0.14), CIHLA, 0.8, true)
	for i in nastavcu:
		var x := (float(i) + 0.5) / nastavcu * s - s * 0.5
		plast(Vector3(x, 0, 0), 0.15, 0.12, v + 0.14, v + 0.62, 6, CIHLA)


func vikyr(s: float, v: float, hloubka: float, pultovy: bool) -> void:
	var x := s * 0.5
	var uv2 := Vector2(s * 0.72, v * 0.78)
	stena(Vector3(-x, -0.6, 0), Vector3(x, -0.6, 0), Vector3(x, v, 0), Vector3(-x, v, 0), STIT, Vector2.ZERO, 1.1)
	stena(Vector3(x, -0.6, 0), Vector3(x, -0.6, -hloubka), Vector3(x, v, -hloubka), Vector3(x, v, 0), PLECH)
	stena(Vector3(-x, -0.6, -hloubka), Vector3(-x, -0.6, 0), Vector3(-x, v, 0), Vector3(-x, v, -hloubka), PLECH)
	samostatne_okno(Vector3(0, v * 0.1, 0.03), uv2)
	var p := 0.2
	if pultovy:
		stena(Vector3(-x - p, v - 0.06, p), Vector3(x + p, v - 0.06, p), Vector3(x + p, v + hloubka * 0.32, -hloubka), Vector3(-x - p, v + hloubka * 0.32, -hloubka), TASKY)
		kvadr(Vector3(-x - p, v - 0.16, p - 0.08), Vector3(x + p, v - 0.04, p + 0.02), RIMSA)
	else:
		var h := v + s * 0.52
		stena3(Vector3(-x, v, 0), Vector3(x, v, 0), Vector3(0, h, 0), STIT, 1.1)
		stena(Vector3(x + p, v - 0.14, p), Vector3(x + p, v - 0.14, -hloubka - 1.2), Vector3(0, h, -hloubka - 1.2), Vector3(0, h, p), TASKY)
		stena(Vector3(-x - p, v - 0.14, -hloubka - 1.2), Vector3(-x - p, v - 0.14, p), Vector3(0, h, p), Vector3(0, h, -hloubka - 1.2), TASKY)


## Střešní okno leží v rovině střechy; natočí ho až instance.
func stresni_okno() -> void:
	kvadr(Vector3(-0.48, -0.05, -0.70), Vector3(0.48, 0.09, 0.70), PLECH)
	var uv: Array[Vector2] = [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]
	ctyruhelnik(Vector3(-0.44, 0.11, 0.66), Vector3(0.44, 0.11, 0.66), Vector3(0.44, 0.11, -0.66), Vector3(-0.44, 0.11, -0.66), OKNO, uv, Vector2(0.88, 1.32))


func antena(v: float) -> void:
	kvadr(Vector3(-0.035, -0.8, -0.035), Vector3(0.035, v, 0.035), PLECH)
	kvadr(Vector3(-0.03, v * 0.86, -0.8), Vector3(0.03, v * 0.86 + 0.05, 0.8), PLECH)
	for i in 6:
		var z := -0.75 + i * 0.3
		var s := 0.55 - i * 0.05
		kvadr(Vector3(-s, v * 0.87, z - 0.02), Vector3(s, v * 0.87 + 0.04, z + 0.02), PLECH)


# --- lampy a auta (značky pro svetla.gdshader) --------------------------------------------------

func lampa(vyska: float) -> void:
	kvadr(Vector3(-0.07, 0, -0.07), Vector3(0.07, vyska - 0.5, 0.07), 0.0)
	plast(Vector3.ZERO, 0.16, 0.26, vyska - 0.5, vyska + 0.12, 6, 0.5)
	plast(Vector3.ZERO, 0.32, 0.0, vyska + 0.12, vyska + 0.45, 6, 0.0)


func auto() -> void:
	kvadr(Vector3(-0.88, 0.25, -2.1), Vector3(0.88, 0.85, 2.1), 0.0)
	var k: Array[Vector3] = [Vector3(-0.78, 0.85, 1.0), Vector3(0.78, 0.85, 1.0), Vector3(0.66, 1.42, 0.35), Vector3(-0.66, 1.42, 0.35), Vector3(-0.78, 0.85, -1.7), Vector3(0.78, 0.85, -1.7), Vector3(0.66, 1.42, -1.1), Vector3(-0.66, 1.42, -1.1)]
	stena(k[0], k[1], k[2], k[3], 0.0)
	stena(k[5], k[4], k[7], k[6], 0.0)
	stena(k[1], k[5], k[6], k[2], 0.0)
	stena(k[4], k[0], k[3], k[7], 0.0)
	stena(k[3], k[2], k[6], k[7], 0.0)
	for s: float in [-0.62, 0.62]:
		kvadr(Vector3(s - 0.17, 0.52, 2.1), Vector3(s + 0.17, 0.74, 2.16), 0.5)
		kvadr(Vector3(s - 0.18, 0.55, -2.16), Vector3(s + 0.18, 0.75, -2.1), 1.0)


# --- kostely (značky pro kostel.gdshader) -------------------------------------------------------

func _pinakl(p: Vector3, s: float, v: float) -> void:
	kvadr(p + Vector3(-s, 0, -s), p + Vector3(s, v * 0.42, s), K_KAMEN)
	plast(p, s * 1.25, 0.0, v * 0.42, v, 4, K_KAMEN, PI / 4.0)


func _lomene_okno(stred: Vector3, vpravo: Vector3, s: float, v: float) -> void:
	# Hrotité okno: obdélník a trojúhelník kousek před zdí, `stred` je střed spodní hrany.
	var x := vpravo * s * 0.5
	var y := Vector3(0, v * 0.78, 0)
	stena(stred - x, stred + x, stred + x + y, stred - x + y, K_OKNO)
	stena3(stred - x + y, stred + x + y, stred + Vector3(0, v, 0), K_OKNO)


## Katedrála: síňové trojlodí s příkrou střechou, opěráky a jediná štíhlá věž s ochozem a jehlancem.
## Pata je v počátku pod věží, loď pokračuje k -x, takže od nás stojí věž vpravo.
func katedrala() -> void:
	var delka := 62.0
	var pul := 14.0
	var okap := 24.0
	var hreben := 46.0
	var x0 := -6.5 - delka
	var x1 := -6.5
	stena(Vector3(x0, 0, pul), Vector3(x1, 0, pul), Vector3(x1, okap, pul), Vector3(x0, okap, pul), K_KAMEN)
	stena(Vector3(x1, 0, -pul), Vector3(x0, 0, -pul), Vector3(x0, okap, -pul), Vector3(x1, okap, -pul), K_KAMEN)
	stena(Vector3(x1, 0, pul), Vector3(x1, 0, -pul), Vector3(x1, okap, -pul), Vector3(x1, okap, pul), K_KAMEN)
	stena3(Vector3(x1, okap, pul), Vector3(x1, okap, -pul), Vector3(x1, hreben, 0), K_KAMEN)
	# Presbytář je užší a nižší, uzavřený polygonem.
	var xs := x0 + 4.0
	stena(Vector3(x0, okap - 0.4, pul + 0.7), Vector3(x1, okap - 0.4, pul + 0.7), Vector3(x1, hreben, 0), Vector3(xs + 6.0, hreben, 0), K_STRECHA)
	stena(Vector3(x1, okap - 0.4, -pul - 0.7), Vector3(x0, okap - 0.4, -pul - 0.7), Vector3(xs + 6.0, hreben, 0), Vector3(x1, hreben, 0), K_STRECHA)
	stena3(Vector3(x0, okap - 0.4, -pul - 0.7), Vector3(x0, okap - 0.4, pul + 0.7), Vector3(xs + 6.0, hreben, 0), K_STRECHA)
	stena(Vector3(x0, 0, -pul), Vector3(x0, 0, pul), Vector3(x0, okap, pul), Vector3(x0, okap, -pul), K_KAMEN)
	plast(Vector3(x0 - 6.0, 0, 0), 8.6, 8.6, 0.0, 20.0, 8, K_KAMEN, PI / 8.0)
	plast(Vector3(x0 - 6.0, 0, 0), 9.3, 0.0, 19.6, 33.0, 8, K_STRECHA, PI / 8.0)
	kvadr(Vector3(x0, okap - 1.0, pul), Vector3(x1, okap - 0.1, pul + 0.6), K_KAMEN, 1.2)
	# Sanktusník na hřebeni.
	plast(Vector3(x0 + 26.0, 0, 0), 1.0, 1.0, hreben - 1.5, hreben + 4.0, 8, K_PLECH)
	plast(Vector3(x0 + 26.0, 0, 0), 1.3, 0.0, hreben + 4.0, hreben + 14.0, 8, K_PLECH)
	var poli := 7
	for i in poli + 1:
		var x := lerpf(x0 + 0.8, x1 - 3.0, float(i) / poli)
		for strana: float in [-1.0, 1.0]:
			var z := strana * (pul + 1.5)
			kvadr(Vector3(x - 0.75, 0, minf(z, strana * pul)), Vector3(x + 0.75, okap * 0.86, maxf(z, strana * pul)), K_KAMEN)
			kvadr(Vector3(x - 0.95, 0, z - 0.9), Vector3(x + 0.95, okap * 0.46, z + 0.9), K_KAMEN)
			_pinakl(Vector3(x, okap * 0.86, strana * (pul + 0.9)), 0.55, 6.2)
		if i < poli:
			var xo := x + (x1 - 3.8 - x0) / poli * 0.5
			_lomene_okno(Vector3(xo, 5.5, pul + 0.06), Vector3.RIGHT, 3.1, 15.5)
			kvadr(Vector3(xo - 0.12, 5.5, pul + 0.05), Vector3(xo + 0.12, 18.0, pul + 0.16), K_KAMEN)
	# Věž: hranol se třemi odstupněními, nárožní opěráky, zvuková okna, ochoz.
	var w := 6.6
	var vy := 58.0
	for i in 3:
		var f := w - i * 0.35
		kvadr(Vector3(-f, vy * i / 3.0, -f), Vector3(f, vy * (i + 1) / 3.0, f), K_KAMEN)
		kvadr(Vector3(-f - 0.35, vy * (i + 1) / 3.0 - 0.9, -f - 0.35), Vector3(f + 0.35, vy * (i + 1) / 3.0 - 0.2, f + 0.35), K_KAMEN, 1.15, true)
	for sx: float in [-1.0, 1.0]:
		for sz: float in [-1.0, 1.0]:
			for i in 3:
				var o := 1.55 - i * 0.38
				var c := Vector3(sx * (w - 0.4), vy * i / 3.0, sz * (w - 0.4))
				kvadr(c + Vector3(-o, 0, -o), c + Vector3(o, vy / 3.0 - 0.6, o), K_KAMEN)
			_pinakl(Vector3(sx * (w - 0.2), vy, sz * (w - 0.2)), 0.95, 15.0)
	for q in 4:
		var smer := Vector3(sin(q * PI / 2.0), 0, cos(q * PI / 2.0))
		var vpravo := Vector3(smer.z, 0, -smer.x)
		for sx: float in [-1.9, 1.9]:
			_lomene_okno(smer * (w - 0.62) + vpravo * sx + Vector3(0, vy * 0.70, 0), vpravo, 1.9, 13.0)
			_lomene_okno(smer * (w - 0.27) + vpravo * sx + Vector3(0, vy * 0.40, 0), vpravo, 1.2, 8.0)
		# Kamenné zábradlí ochozu.
		for i in 7:
			var s := smer * (w + 0.1) + vpravo * lerpf(-w + 1.5, w - 1.5, i / 6.0) + Vector3(0, vy, 0)
			kvadr(s + Vector3(-0.16, 0, -0.16), s + Vector3(0.16, 1.5, 0.16), K_KAMEN)
		var za := smer * (w + 0.1) + Vector3(0, vy + 1.3, 0)
		var ro := vpravo.abs() * (w - 0.8) + smer.abs() * 0.18
		kvadr(za - ro, za + ro + Vector3(0, 0.3, 0), K_KAMEN)
		kvadr(smer * w + Vector3(0, vy * 0.61, 0) - (vpravo.abs() * 1.5 + smer.abs() * 0.1), smer * w + Vector3(0, vy * 0.61 + 3.0, 0) + (vpravo.abs() * 1.5 + smer.abs() * 0.1), K_OKNO)
	# Osmiboký nástavec a jehlanec s vikýřky.
	plast(Vector3.ZERO, 5.4, 5.1, vy, vy + 5.0, 8, K_KAMEN, PI / 8.0)
	plast(Vector3.ZERO, 5.7, 2.2, vy + 5.0, vy + 25.0, 8, K_PLECH, PI / 8.0)
	plast(Vector3.ZERO, 2.2, 0.0, vy + 25.0, 103.0, 8, K_PLECH, PI / 8.0)
	for q in 4:
		var smer := Vector3(sin(q * PI / 2.0), 0, cos(q * PI / 2.0))
		plast(smer * 4.0 + Vector3(0, 0, 0), 0.9, 0.0, vy + 9.0, vy + 14.5, 4, K_PLECH, PI / 4.0)
	kvadr(Vector3(-0.09, 102.0, -0.09), Vector3(0.09, 106.0, 0.09), K_ZLATO)
	plast(Vector3.ZERO, 0.45, 0.0, 103.4, 104.2, 8, K_ZLATO)


## Barokní věž s cibulovou bání.
func cibulova_vez(w: float, vy: float) -> void:
	kvadr(Vector3(-w, 0, -w), Vector3(w, vy, w), K_KAMEN)
	kvadr(Vector3(-w - 0.4, vy - 0.8, -w - 0.4), Vector3(w + 0.4, vy, w + 0.4), K_KAMEN, 1.1, true)
	for q in 4:
		var smer := Vector3(sin(q * PI / 2.0), 0, cos(q * PI / 2.0))
		_lomene_okno(smer * (w + 0.05) + Vector3(0, vy * 0.72, 0), Vector3(smer.z, 0, -smer.x), w * 0.6, vy * 0.18)
	var obrys: Array[Vector2] = [Vector2(1.12, 0.0), Vector2(1.02, 0.35), Vector2(1.18, 0.9), Vector2(1.12, 1.5), Vector2(0.82, 2.05), Vector2(0.42, 2.45), Vector2(0.36, 2.6), Vector2(0.36, 3.3), Vector2(0.50, 3.5), Vector2(0.42, 3.8), Vector2(0.12, 4.15), Vector2(0.0, 5.3)]
	for i in obrys.size() - 1:
		plast(Vector3.ZERO, obrys[i].x * w, obrys[i + 1].x * w, vy + obrys[i].y * w, vy + obrys[i + 1].y * w, 12, K_PLECH)


## Štíhlá gotická věžička s jehlancem.
func jehlova_vez(w: float, vy: float, spice: float) -> void:
	kvadr(Vector3(-w, 0, -w), Vector3(w, vy, w), K_KAMEN)
	kvadr(Vector3(-w - 0.3, vy - 0.6, -w - 0.3), Vector3(w + 0.3, vy, w + 0.3), K_KAMEN, 1.1, true)
	for q in 4:
		var smer := Vector3(sin(q * PI / 2.0), 0, cos(q * PI / 2.0))
		_lomene_okno(smer * (w + 0.05) + Vector3(0, vy * 0.7, 0), Vector3(smer.z, 0, -smer.x), w * 0.7, vy * 0.2)
		var roh := Vector3(w * (1.0 if q < 2 else -1.0), vy, w * (1.0 if q % 2 == 0 else -1.0))
		plast(roh, w * 0.28, 0.0, 0.0, spice * 0.32, 6, K_PLECH)
	plast(Vector3.ZERO, w * 1.12, w * 0.42, vy, vy + spice * 0.55, 8, K_PLECH, PI / 8.0)
	plast(Vector3.ZERO, w * 0.42, 0.0, vy + spice * 0.55, vy + spice, 8, K_PLECH, PI / 8.0)


## Kostelní loď s valbovou střechou; přidává se k věžím.
func lod(m: Vector3, v: Vector3, hreben: float) -> void:
	kvadr(m, v, K_KAMEN)
	var zs := (m.z + v.z) * 0.5
	var k := (v.z - m.z) * 0.35
	var a := Vector3(m.x - 0.5, v.y - 0.2, v.z + 0.5)
	var b := Vector3(v.x + 0.5, v.y - 0.2, v.z + 0.5)
	var c := Vector3(v.x + 0.5, v.y - 0.2, m.z - 0.5)
	var d := Vector3(m.x - 0.5, v.y - 0.2, m.z - 0.5)
	var e := Vector3(m.x + k, hreben, zs)
	var f := Vector3(v.x - k, hreben, zs)
	stena(a, b, f, e, K_STRECHA)
	stena(c, d, e, f, K_STRECHA)
	stena3(b, c, f, K_STRECHA)
	stena3(d, a, e, K_STRECHA)
	var poli := int((v.x - m.x) / 5.5)
	for i in poli:
		var x := m.x + (i + 0.5) * (v.x - m.x) / poli
		_lomene_okno(Vector3(x, m.y + (v.y - m.y) * 0.25, v.z + 0.06), Vector3.RIGHT, 1.8, (v.y - m.y) * 0.6)
