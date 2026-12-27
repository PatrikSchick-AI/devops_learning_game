extends Node3D
## Zástupná postava pro zkoušky pohybu: kapsle s nosem, stejné metody a signály jako Postava.

signal dohrano(pohyb: StringName)
const RYCHLOST_CHUZE := Postava.RYCHLOST_CHUZE
const DELKY: Dictionary[StringName, float] = {&"sedni": 1.6, &"vstan": 1.4, &"lehni": 2.6, &"vstan_z_postele": 2.4, &"bere": 1.5}
## Výška těla a sklon na konci pohybu, aby na fotkách bylo poznat, co postava dělá.
const POZY: Dictionary[StringName, Vector2] = {&"sedni": Vector2(1.35, 0), &"sedi": Vector2(1.35, 0), &"pise": Vector2(1.35, 0), &"lehni": Vector2(1.75, -90), &"lezi": Vector2(1.75, -90)}

var pohyb := &"stoji"
var zaznam: Array[StringName] = []
var _telo := Node3D.new()
var _kapsle := CapsuleMesh.new()
var _cas := 0.0


func _ready() -> void:
	var latka := StandardMaterial3D.new()
	latka.albedo_color = Color("d9a441")
	latka.emission_enabled = true
	latka.emission = Color("6a4a18")
	_kapsle.radius = 0.2
	_kapsle.height = 1.75
	var nos := BoxMesh.new()
	nos.size = Vector3(0.08, 0.08, 0.2)
	for d: Array in [[_kapsle, Vector3.ZERO], [nos, Vector3(0, 0.62, 0.24)]]:
		var m := MeshInstance3D.new()
		m.mesh = d[0]
		m.position = d[1]
		m.material_override = latka
		_telo.add_child(m)
	_telo.position.y = 0.875
	add_child(_telo)


func hraj(novy: StringName, _prolnuti := 0.25) -> void:
	pohyb = novy
	zaznam.append(novy)
	_cas = 0.0


func delka(co: StringName) -> float:
	return DELKY.get(co, 1.0)


func _process(delta: float) -> void:
	var pred := _cas
	_cas += delta
	if DELKY.has(pohyb) and pred < DELKY[pohyb] and _cas >= DELKY[pohyb]: dohrano.emit(pohyb)
	var poza: Vector2 = POZY.get(pohyb, Vector2(1.75, 0))
	var podil := 1.0 - exp(-4.0 * delta)
	_kapsle.height = lerpf(_kapsle.height, poza.x, podil)
	_telo.rotation.x = lerp_angle(_telo.rotation.x, deg_to_rad(poza.y), podil)
	_telo.position.y = lerpf(_telo.position.y, 0.75 if poza.y else _kapsle.height * 0.5, podil)
