extends Node3D
## Zkušební stěna s oknem: tmavý byt, rám 5 × 4 tabulky a pár předmětů před sklem,
## aby šlo hodnotit město a sklo tak, jak budou vidět ve hře.

@export var otvor := Rect2(2.26, 1.0, 2.72, 1.86)
@export var sklo_z := -5.09


func _ready() -> void:
	var omitka := _latka(Color(0.42, 0.33, 0.25), 0.9)
	var ocel := _latka(Color(0.025, 0.024, 0.026), 0.55)
	var drevo := _latka(Color(0.16, 0.085, 0.045), 0.6)
	var x0 := otvor.position.x
	var x1 := otvor.end.x
	var y0 := otvor.position.y
	var y1 := otvor.end.y
	_kvadr(Vector3(-2, -0.2, -5.2), Vector3(x0, 4, -5.0), omitka)
	_kvadr(Vector3(x1, -0.2, -5.2), Vector3(9, 4, -5.0), omitka)
	_kvadr(Vector3(x0, -0.2, -5.2), Vector3(x1, y0, -5.0), omitka)
	_kvadr(Vector3(x0, y1, -5.2), Vector3(x1, 4, -5.0), omitka)
	_kvadr(Vector3(-2, -0.2, -5), Vector3(9, 0, 3), drevo)
	_kvadr(Vector3(x0 - 0.1, y0 - 0.05, -5.05), Vector3(x1 + 0.1, y0, -4.78), drevo)
	for i in 6:
		var x := lerpf(x0, x1, i / 5.0)
		_kvadr(Vector3(x - 0.02, y0, -5.12), Vector3(x + 0.02, y1, -5.06), ocel)
	for i in 5:
		var y := lerpf(y0, y1, i / 4.0)
		_kvadr(Vector3(x0, y - 0.018, -5.12), Vector3(x1, y + 0.018, -5.06), ocel)
	# Náhradník monitoru a hlavy hlídá, že se popředí neláme do kapek.
	var obraz := _latka(Color(0.02, 0.03, 0.04), 0.4)
	obraz.emission_enabled = true
	obraz.emission = Color(0.05, 0.16, 0.2)
	_kvadr(Vector3(3.66, 0.86, -4.46), Vector3(4.3, 1.24, -4.42), obraz)
	var hlava := MeshInstance3D.new()
	hlava.mesh = SphereMesh.new()
	hlava.scale = Vector3.ONE * 0.24
	hlava.position = Vector3(3.34, 1.24, -3.62)
	hlava.material_override = _latka(Color(0.06, 0.035, 0.025), 0.9)
	add_child(hlava)


func bez_skla() -> void:
	$Sklo.visible = false


func pul_noc() -> void:
	$Mesto.nastav_cas(23.5)


func poledne() -> void:
	$Mesto.nastav_cas(12.0)


func bez_deste() -> void:
	$Mesto.nastav_dest(0.0)


func _latka(barva: Color, drsnost: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = barva
	m.roughness = drsnost
	return m


func _kvadr(a: Vector3, b: Vector3, m: Material) -> void:
	var u := MeshInstance3D.new()
	var k := BoxMesh.new()
	k.size = b - a
	u.mesh = k
	u.position = (a + b) * 0.5
	u.material_override = m
	add_child(u)


func lupa() -> void:
	bez_skla()
	$Kamera.fov = 9.0
	$Kamera.look_at(Vector3(3.6, 1.72, -5.09))


func obloukem(uhel: float) -> void:
	# Hráč smí kameru pootočit kolem středu pokoje; okraj okna pak nesmí ukázat konec města.
	var stred := Vector3(2.9, 1.2, -1.95)
	var od: Vector3 = $Kamera.position - stred
	$Kamera.position = stred + od.rotated(Vector3.UP, deg_to_rad(uhel))
	$Kamera.look_at(stred)


func vlevo() -> void:
	obloukem(-10.0)


func vpravo() -> void:
	obloukem(10.0)


func poledne_bez_deste() -> void:
	poledne()
	bez_deste()


func prazdno() -> void:
	# Jen zeď a dodatečné efekty: srovnání pro měření času grafiky.
	$Mesto.visible = false
	$Sklo.visible = false


func priblizit() -> void:
	$KameraOkno.current = true


func priblizit_bez_skla() -> void:
	bez_skla()
	priblizit()
