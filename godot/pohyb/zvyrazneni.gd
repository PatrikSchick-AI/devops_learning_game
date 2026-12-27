extends Node3D
## Obrys místa pod myší a krátká značka cíle na podlaze.

const Styl := preload("res://hud/styl.gd")
## Odrazová kamera podlahy vidí jen první vrstvu, takže se obrys ani značka v parketách nezrcadlí.
const VRSTVA := 2
const TRVANI_ZNACKY := 0.8

var _obrys := MeshInstance3D.new()
var _znacka := MeshInstance3D.new()
var _latka_obrysu := ShaderMaterial.new()
var _latka_znacky := ShaderMaterial.new()
var _sila := 0.0
var _cil_sily := 0.0
var _cas_znacky := 1.0


func _init() -> void:
	_latka_obrysu.shader = preload("res://pohyb/zvyrazneni.gdshader")
	_latka_znacky.shader = preload("res://pohyb/znacka.gdshader")
	_obrys.mesh = BoxMesh.new()
	var ctverec := PlaneMesh.new()
	ctverec.size = Vector2(0.44, 0.44)
	_znacka.mesh = ctverec
	for d: Array in [[_obrys, _latka_obrysu], [_znacka, _latka_znacky]]:
		var m: MeshInstance3D = d[0]
		var latka: ShaderMaterial = d[1]
		latka.set_shader_parameter("barva", Styl.MATA)
		m.material_override = latka
		m.layers = VRSTVA
		m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		m.visible = false
		add_child(m)


## Prázdné obaly obrys zhasnou. Volá se každý snímek, Karel se hýbe.
func ukaz(obaly: Array[Transform3D], skrz: bool) -> void:
	_cil_sily = 0.0 if obaly.is_empty() else 1.0
	if obaly.is_empty(): return
	var zpet: Array[Projection] = []
	var kolem := obaly[0] * AABB(-Vector3.ONE * 0.5, Vector3.ONE)
	for o in obaly:
		zpet.append(Projection(o.affine_inverse()))
		kolem = kolem.merge(o * AABB(-Vector3.ONE * 0.5, Vector3.ONE))
	_latka_obrysu.set_shader_parameter("obaly", zpet)
	_latka_obrysu.set_shader_parameter("pocet", obaly.size())
	_latka_obrysu.set_shader_parameter("skrz", skrz)
	# Čára vede těsně vedle věci, proto je kreslený kvádr o kousek větší.
	_obrys.transform = Transform3D(Basis.from_scale(kolem.size + Vector3.ONE * 0.2), kolem.get_center())


func oznac(bod: Vector3) -> void:
	_znacka.position = Vector3(bod.x, 0.05, bod.z)  # nad vlasem koberce
	_cas_znacky = 0.0


func _process(delta: float) -> void:
	_sila = move_toward(_sila, _cil_sily, delta * 8.0)
	_obrys.visible = _sila > 0.0
	_latka_obrysu.set_shader_parameter("sila", _sila)
	_cas_znacky = minf(_cas_znacky + delta / TRVANI_ZNACKY, 1.0)
	_znacka.visible = _cas_znacky < 1.0
	_latka_znacky.set_shader_parameter("cas", _cas_znacky)
