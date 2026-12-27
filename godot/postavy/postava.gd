class_name Postava
extends Node3D
## Živá postava: kostra s pohyby z podklady/postavy, prolínání, mrkání, řeč a pohled. Po bytě ji vozí ten, kdo ji vede.

signal dohrano(pohyb: StringName)

const PODKLADY := "res://podklady/postavy/"
## Stejná hodnota je v smer/blender/ziva.py, chůze je spočítaná přesně na ni.
const RYCHLOST_CHUZE := 1.1
const SMYCKY: Array[StringName] = [&"stoji", &"jde", &"sedi", &"pise", &"lezi", &"mluvi", &"telefon", &"stoji_pizza", &"jde_pizza"]
const VLEZE: Array[StringName] = [&"lehni", &"lezi", &"vstan_z_postele"]
## Kam až se otočí hlava (radiány) a jak rychle.
const OTOCENI_HLAVY := Vector2(0.95, 0.4)
const RYCHLOST_HLAVY := 5.0
## Věci do ruky, které patří jen k jednomu pohybu.
const VECI: Dictionary[String, StringName] = {"telefon": &"telefon", "kousek": &"ji"}
## Koule pro měkký stín: mezi kterými klouby leží, v jakém podílu a s jakým poloměrem.
const KOULE := [
	["foot_l", "ball_l", 0.5, 0.13], ["foot_r", "ball_r", 0.5, 0.13],
	["calf_l", "foot_l", 0.35, 0.085], ["calf_r", "foot_r", 0.35, 0.085],
	["thigh_l", "calf_l", 0.45, 0.11], ["thigh_r", "calf_r", 0.45, 0.11],
	["pelvis", "spine_01", 0.0, 0.17], ["spine_03", "neck_01", 0.4, 0.18],
]

@export_enum("hrac", "karel") var kdo := "hrac"

var _model: Node3D
var _kostra: Skeleton3D
var _prehravac: AnimationPlayer
var _telo: MeshInstance3D
var _pohyb := &""
var _pak := &""
var _kam := Vector3.INF
var _pohled := Vector2.ZERO
var _mrkne_za := 2.0
var _minule := Vector3.ZERO
var _cas := 0.0


func _ready() -> void:
	_model = (load("%s%s.glb" % [PODKLADY, kdo]) as PackedScene).instantiate()
	add_child(_model)
	_kostra = _model.find_children("*", "Skeleton3D", true, false)[0]
	_prehravac = _model.find_children("*", "AnimationPlayer", true, false)[0]
	_telo = _kostra.find_child("telo*", true, false)
	# Kost Root nese posun při sedání a lehání. Ten dělá ten, kdo postavu vede, tady se z pohybu jen odečte.
	_prehravac.root_motion_track = NodePath("%s:Root" % _prehravac.get_node(_prehravac.root_node).get_path_to(_kostra))
	for p in SMYCKY:
		if _prehravac.has_animation(p): _prehravac.get_animation(p).loop_mode = Animation.LOOP_LINEAR
	_prehravac.animation_finished.connect(_na_konci)
	_prehravac.mixer_applied.connect(_otoc_hlavu)
	pizza(false)
	_oblec()
	_minule = global_position
	hraj(&"stoji", 0.0)


## Přehraje pohyb. Mezi klidným sezením a psaním vede ruce přes hranu stolu, vstává se až s židlí otočenou od něj.
func hraj(pohyb: StringName, prolnuti := 0.25) -> void:
	if not _prehravac.has_animation(pohyb):
		push_warning("Postava %s nemá pohyb %s" % [kdo, pohyb])
		return
	var odkud := _pohyb
	_pohyb = pohyb
	_pak = &""
	if odkud in [&"sedi", &"sedni"] and pohyb == &"pise" or odkud == &"pise" and pohyb == &"sedi":
		_pak = pohyb
		if pohyb == &"pise": _prehravac.play(&"k_psani", prolnuti)
		else: _prehravac.play_backwards(&"k_psani", prolnuti)
	else: _prehravac.play(pohyb, prolnuti)
	for vec: String in VECI: _ukaz(vec, pohyb == VECI[vec])


func delka(pohyb: StringName) -> float:
	return _prehravac.get_animation(pohyb).length if _prehravac.has_animation(pohyb) else 0.0


## Bod ve světě kousek nad hlavou.
func hlava() -> Vector3:
	return _kloub(&"head") + Vector3.UP * 0.33


## Krabice s pizzou na levé ruce.
func pizza(ma: bool) -> void:
	_ukaz("pizza", ma)


## Osm koulí uvnitř těla (xyz střed ve světě, w poloměr) pro Zastin.nastav(). Schovaná postava nestíní.
func koule() -> Array[Vector4]:
	var vysledek: Array[Vector4] = []
	if not is_visible_in_tree(): return vysledek
	for k: Array in KOULE:
		var bod := _kloub(k[0]).lerp(_kloub(k[1]), k[2])
		vysledek.append(Vector4(bod.x, bod.y, bod.z, k[3]))
	return vysledek


## Hlava se jemně natočí k bodu ve světě. Vector3.INF ji vrátí rovně.
func podivej_se(kam: Vector3) -> void:
	_kam = kam


func _kloub(kost: StringName) -> Vector3:
	return _kostra.global_transform * _kostra.get_bone_global_pose(_kostra.find_bone(kost)).origin


func _ukaz(vec: String, ano: bool) -> void:
	for k: Node3D in _kostra.find_children(vec + "*", "MeshInstance3D", true, false): k.visible = ano


func _na_konci(pohyb: StringName) -> void:
	if pohyb == &"k_psani": _prehravac.play(_pak, 0.0 if _pak == &"pise" else 0.2)
	else: dohrano.emit(pohyb)


func _process(delta: float) -> void:
	_cas += delta
	# Při rozjezdu a brzdění se krok zpomalí podle skutečné rychlosti, jinak by nohy klouzaly.
	var rychlost := (global_position - _minule).length() / maxf(delta, 0.0001)
	_minule = global_position
	_prehravac.speed_scale = clampf(rychlost / RYCHLOST_CHUZE, 0.55, 1.25) if _pohyb in [&"jde", &"jde_pizza"] and rychlost > 0.05 else 1.0
	_mrkne_za -= delta
	if _mrkne_za < -0.16: _mrkne_za = randf_range(1.8, 6.0)
	var zavrene := 1.0 if _pohyb == &"lezi" else clampf(1.3 - absf(_mrkne_za + 0.08) / 0.06, 0.0, 1.0)
	_tvar(&"mrk", move_toward(_telo.get("blend_shapes/mrk"), zavrene, delta * (1.2 if _pohyb == &"lezi" else 30.0)))
	var mluvi := _pohyb == &"mluvi" or _pohyb == &"telefon" and sin(_cas * 0.7) > -0.2
	_tvar(&"usta", lerpf(_telo.get("blend_shapes/usta"), 0.24 * maxf(0.0, sin(_cas * 17.0) * 0.6 + sin(_cas * 7.3) * 0.5) if mluvi else 0.0, 1.0 - exp(-20.0 * delta)))


func _tvar(jmeno: StringName, kolik: float) -> void:
	_telo.set("blend_shapes/" + jmeno, kolik)


## Po každém snímku pohybu přidá natočení hlavy, dvě pětiny krkem a zbytek hlavou.
func _otoc_hlavu() -> void:
	var cil := Vector2.ZERO
	var krk := _kostra.find_bone("neck_01")
	if _kam.is_finite() and not _pohyb in VLEZE:
		var v := _kostra.global_transform.affine_inverse() * _kam - _kostra.get_bone_global_pose(krk).origin - Vector3.UP * 0.15
		cil = Vector2(atan2(v.x, v.z), -atan2(v.y, Vector2(v.x, v.z).length()))
		# Co má za zády, za tím se neotáčí.
		if absf(cil.x) > 2.2: cil = Vector2.ZERO
		cil = cil.clamp(-OTOCENI_HLAVY, OTOCENI_HLAVY)
	_pohled = _pohled.lerp(cil, 1.0 - exp(-RYCHLOST_HLAVY * get_process_delta_time()))
	if _pohled.length() < 0.002: return
	for kost: int in [krk, _kostra.find_bone("head")]:
		var dil := _pohled * (0.4 if kost == krk else 0.6)
		var nad := _kostra.get_bone_global_pose(_kostra.get_bone_parent(kost)).basis.get_rotation_quaternion()
		var otoc := Quaternion(Vector3.UP, dil.x) * Quaternion(Vector3.RIGHT, dil.y)
		_kostra.set_bone_pose_rotation(kost, nad.inverse() * otoc * nad * _kostra.get_bone_pose_rotation(kost))


func _oblec() -> void:
	var povrchy: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(PODKLADY + "povrchy.json")).povrchy
	if ResourceLoader.exists("res://svet/ziva.gd"):
		load("res://svet/ziva.gd").oblec(_model, povrchy, PODKLADY + "textury/")
		return
	# Bez světla z bytu (zkušební projekt) stačí obyčejné materiály.
	for cast: MeshInstance3D in _model.find_children("*", "MeshInstance3D", true, false):
		for i in cast.mesh.get_surface_count():
			cast.set_surface_override_material(i, _obycejny(povrchy.get(cast.mesh.surface_get_material(i).resource_name, {})))


func _obycejny(p: Dictionary) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	var b: Array = p.get("barva", [1, 1, 1])
	m.albedo_color = Color(b[0], b[1], b[2]).linear_to_srgb()
	m.vertex_color_use_as_albedo = p.get("vrcholy", false)
	m.roughness = p.get("drsnost", 0.7)
	m.metallic = p.get("kov", 0.0)
	if p.has("t_barva"): m.albedo_texture = load(PODKLADY + "textury/" + String(p.t_barva))
	if p.has("t_normala"):
		m.normal_enabled = true
		m.normal_texture = load(PODKLADY + "textury/" + String(p.t_normala))
		m.normal_scale = p.sila_normaly
	if p.has("t_arm"):
		m.roughness_texture = load(PODKLADY + "textury/" + String(p.t_arm))
		m.roughness_texture_channel = int(p.drsnost_kanal) as BaseMaterial3D.TextureChannel
	if p.get("vyrez", false):
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
		m.alpha_scissor_threshold = 0.45
	if p.get("dvojite", false): m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m
