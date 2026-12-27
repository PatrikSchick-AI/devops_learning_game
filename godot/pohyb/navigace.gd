class_name Navigace
extends RefCounted
## Hledání cesty po volné podlaze. Mřížku počítá nastroje/prekazky.gd z geometrie bytu, poloměr postavy už je v ní započítaný.

const MRIZKA := "res://pohyb/mrizka.json"
## Buňka, kde něco leží nebo stojí druhá postava, se počítá jako tolik obyčejných: projde se tudy, jen když není kudy jinudy.
const VAHA_PREKAZKY := 12.0
const ODSTUP_OD_OSOBY := 0.45
## Cesta se drží ještě tolik od okraje volna, když je kde. Díky tomu zatáčí obloukem a ne po hraně nábytku.
const REZERVA := 0.15
const KROK := 0.08
const HLAZENI := 40

## Druhá postava v bytě, cesta ji obchází.
var osoba: Node3D

var _bunka: float
var _pocatek: Vector2
var _mrizka := AStarGrid2D.new()
var _volne: Array[Vector2i] = []
var _nabito: Dictionary[Vector2i, bool] = {}
var _odstup: Dictionary[Vector2i, float] = {}
var _u_osoby: Array[Vector2i] = []


func _init() -> void:
	var d: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(MRIZKA))
	_bunka = d.bunka
	_pocatek = Vector2(d.x, d.z)
	var radky := PackedStringArray(d.radky)
	_mrizka.region = Rect2i(0, 0, radky[0].length(), radky.size())
	_mrizka.diagonal_mode = AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
	_mrizka.default_compute_heuristic = AStarGrid2D.HEURISTIC_OCTILE
	_mrizka.default_estimate_heuristic = AStarGrid2D.HEURISTIC_OCTILE
	_mrizka.update()
	_mrizka.fill_solid_region(_mrizka.region)
	for z in radky.size():
		for x in radky[z].length():
			var znak := radky[z][x]
			if znak != "." and znak != ",": continue
			var b := Vector2i(x, z)
			_volne.append(b)
			_mrizka.set_point_solid(b, false)
			if znak == ",":
				_nabito[b] = true
				_mrizka.set_point_weight_scale(b, VAHA_PREKAZKY)
	for b in _volne: _odstup[b] = _spocti_odstup(b)


func volno(bod: Vector3) -> bool:
	return _odstup.has(_na_bunku(bod))


## Nejbližší místo, kde se dá stát. Všechno volno v mřížce je propojené, takže se tam dá i dojít.
func nejblizsi(bod: Vector3) -> Vector3:
	if volno(bod): return Vector3(bod.x, 0.0, bod.z)
	var cil := Vector2(bod.x, bod.z)
	var nej := _volne[0]
	for b in _volne:
		if _stred(b).distance_squared_to(cil) < _stred(nej).distance_squared_to(cil): nej = b
	return Vector3(_stred(nej).x, 0.0, _stred(nej).y)


## Body cesty po zhruba osmi centimetrech, od místa odkud do cíle. Cíl mimo volno se nahradí nejbližším volným místem.
func cesta(odkud: Vector3, kam: Vector3) -> PackedVector3Array:
	var start := nejblizsi(odkud)
	var cil := nejblizsi(kam)
	_obejdi_osobu()
	var body := PackedVector2Array([Vector2(start.x, start.z)])
	for b in _mrizka.get_id_path(_na_bunku(start), _na_bunku(cil)).slice(1, -1): body.append(_stred(b))
	body.append(Vector2(cil.x, cil.z))
	body = _vyhlad(_rozdel(_narovnej(body)))
	var vysledek := PackedVector3Array()
	if not volno(odkud): vysledek.append(Vector3(odkud.x, 0.0, odkud.z))
	for b in body: vysledek.append(Vector3(b.x, 0.0, b.y))
	return vysledek


## Krok přímého pohybu: když je v cestě překážka, sklouzne podél ní, čelem do ní se zastaví.
func posun(odkud: Vector3, kam: Vector3) -> Vector3:
	for uhel: float in [0.0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]:
		var bod := odkud + (kam - odkud).rotated(Vector3.UP, uhel) * cos(uhel)
		if volno(bod): return bod
	return odkud


func _obejdi_osobu() -> void:
	for b in _u_osoby:
		_nabito.erase(b)
		_mrizka.set_point_weight_scale(b, 1.0)
	_u_osoby.clear()
	if not is_instance_valid(osoba) or not osoba.is_visible_in_tree(): return
	var kde := Vector2(osoba.global_position.x, osoba.global_position.z)
	for b in _volne:
		if _nabito.has(b) or _stred(b).distance_to(kde) > ODSTUP_OD_OSOBY: continue
		_u_osoby.append(b)
		_nabito[b] = true
		_mrizka.set_point_weight_scale(b, VAHA_PREKAZKY)


## Vynechá body, mezi kterými je rovná volná cesta.
func _narovnej(body: PackedVector2Array) -> PackedVector2Array:
	var vysledek := PackedVector2Array([body[0]])
	var i := 0
	while i < body.size() - 1:
		var j := body.size() - 1
		while j > i + 1 and not _primo(body[i], body[j], false): j -= 1
		vysledek.append(body[j])
		i = j
	return vysledek


func _rozdel(body: PackedVector2Array) -> PackedVector2Array:
	var vysledek := PackedVector2Array([body[0]])
	for i in range(1, body.size()):
		var dilu := maxi(1, ceili(body[i - 1].distance_to(body[i]) / KROK))
		for k in range(1, dilu + 1): vysledek.append(body[i - 1].lerp(body[i], float(k) / dilu))
	return vysledek


## Napnutá gumička: každý bod se stahuje mezi sousedy a u nábytku se odtlačí, ale nikdy neopustí volno.
func _vyhlad(body: PackedVector2Array) -> PackedVector2Array:
	for kolo in HLAZENI:
		for i in range(1, body.size() - 1):
			var novy := body[i].lerp((body[i - 1] + body[i + 1]) * 0.5, 0.6) + _od_kraje(body[i]) * 0.02
			var pres_veci := _nabito.has(_bunka_bodu(body[i]))
			if _primo(body[i - 1], novy, pres_veci) and _primo(novy, body[i + 1], pres_veci): body[i] = novy
	return body


## Je úsečka celá na volné podlaze? Projde přesně ty buňky, které protíná.
## Bez pres_veci se vyhne i tomu, co leží na zemi, a druhé postavě.
func _primo(a: Vector2, b: Vector2, pres_veci: bool) -> bool:
	var c := _bunka_bodu(a)
	var zbyva := (_bunka_bodu(b) - c).abs()
	var smer := Vector2i((b - a).sign())
	var na_bunku := (Vector2.ONE * _bunka / (b - a)).abs()
	var v_bunce := (a - _pocatek) / _bunka - Vector2(c)
	var hrana := Vector2(1.0 - v_bunce.x if smer.x > 0 else v_bunce.x, 1.0 - v_bunce.y if smer.y > 0 else v_bunce.y) * na_bunku
	while true:
		if not _odstup.has(c) or (not pres_veci and _nabito.has(c)): return false
		if zbyva == Vector2i.ZERO: return true
		var osa := 0 if zbyva.y == 0 or (zbyva.x > 0 and hrana.x < hrana.y) else 1
		c[osa] += smer[osa]
		zbyva[osa] -= 1
		hrana[osa] += na_bunku[osa]
	return true


func _od_kraje(bod: Vector2) -> Vector2:
	var b := _bunka_bodu(bod)
	var tady: float = _odstup.get(b, 0.0)  # cesta může začínat na židli, tedy mimo volnou podlahu
	if tady >= REZERVA: return Vector2.ZERO
	var smer := Vector2.ZERO
	for d: Vector2i in [Vector2i.LEFT, Vector2i.RIGHT, Vector2i.UP, Vector2i.DOWN]: smer += Vector2(d) * float(_odstup.get(b + d, 0.0))
	return smer.normalized() * (1.0 - tady / REZERVA)


func _spocti_odstup(b: Vector2i) -> float:
	var nej := REZERVA
	var dosah := ceili(REZERVA / _bunka)
	for dz in range(-dosah, dosah + 1):
		for dx in range(-dosah, dosah + 1):
			var c := b + Vector2i(dx, dz)
			if not _mrizka.is_in_boundsv(c) or _mrizka.is_point_solid(c): nej = minf(nej, Vector2(dx, dz).length() * _bunka)
	return nej


func _na_bunku(bod: Vector3) -> Vector2i:
	return _bunka_bodu(Vector2(bod.x, bod.z))


func _bunka_bodu(bod: Vector2) -> Vector2i:
	return Vector2i(((bod - _pocatek) / _bunka).floor())


func _stred(b: Vector2i) -> Vector2:
	return _pocatek + (Vector2(b) + Vector2(0.5, 0.5)) * _bunka
