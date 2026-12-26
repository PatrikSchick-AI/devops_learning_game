@tool
class_name Prach
extends MultiMeshInstance3D
## Poletující prach v místnosti. Pohyb dělá shader, skript jen jednou rozdá náhodná semínka.

@export_range(0, 6000) var pocet: int = 1400:
	set(hodnota):
		pocet = hodnota
		if is_node_ready():
			_postav()
@export var seminko: int = 360


func _ready() -> void:
	_postav()


func _postav() -> void:
	var nahoda := RandomNumberGenerator.new()
	nahoda.seed = seminko
	var ctverec := QuadMesh.new()
	ctverec.size = Vector2.ONE
	var roj := MultiMesh.new()
	roj.transform_format = MultiMesh.TRANSFORM_3D
	roj.use_custom_data = true
	roj.mesh = ctverec
	roj.instance_count = pocet
	for i in pocet:
		roj.set_instance_transform(i, Transform3D.IDENTITY)
		roj.set_instance_custom_data(i, Color(nahoda.randf(), nahoda.randf(), nahoda.randf(), nahoda.randf()))
	multimesh = roj
	# Polohy vznikají až v shaderu, ořez proto potřebuje obálku celé místnosti.
	custom_aabb = AABB(Vector3(0.0, 0.0, -5.0), Vector3(6.4, 3.3, 6.5))
