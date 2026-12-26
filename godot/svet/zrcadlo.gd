class_name Zrcadlo
extends SubViewport
## Rovinný odraz podlahy: kamera zrcadlená podle roviny y = 0 kreslí byt do textury, kterou čte shader parket.

const VRSTVA_ZRCADLA := 1 << 19
@export var meritko := 0.5
var kamera := Camera3D.new()
var material: ShaderMaterial


func _ready() -> void:
	use_hdr_2d = true
	render_target_update_mode = SubViewport.UPDATE_ALWAYS
	msaa_3d = Viewport.MSAA_DISABLED
	positional_shadow_atlas_size = 0
	# Bez podlahy samotné; zvláštní vrstva dává shaderům vědět, že kreslí odraz.
	kamera.cull_mask = 1 | VRSTVA_ZRCADLA
	var e := Environment.new()
	e.background_mode = Environment.BG_COLOR
	e.background_color = Color(0.02, 0.03, 0.05)
	e.ambient_light_source = Environment.AMBIENT_SOURCE_DISABLED
	e.reflected_light_source = Environment.REFLECTION_SOURCE_DISABLED
	kamera.environment = e
	add_child(kamera)


func sleduj(zdroj: Camera3D) -> void:
	var rozmer := Vector2i(zdroj.get_viewport().get_visible_rect().size * meritko)
	if size != rozmer: size = rozmer
	var t := zdroj.global_transform
	var b := t.basis
	# Zrcadlení obrací orientaci os, proto se vodorovná osa otočí zpět a shader čte obraz stranově převrácený.
	kamera.global_transform = Transform3D(Basis(-_dolu(b.x), _dolu(b.y), _dolu(b.z)), _dolu(t.origin))
	kamera.fov = zdroj.fov
	kamera.keep_aspect = zdroj.keep_aspect
	kamera.near = 0.1
	kamera.far = 4000.0
	if material: material.set_shader_parameter("zrcadlo", get_texture())


func _dolu(v: Vector3) -> Vector3:
	return Vector3(v.x, -v.y, v.z)
