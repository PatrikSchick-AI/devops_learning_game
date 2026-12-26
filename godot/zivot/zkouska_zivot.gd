extends Node3D
## Zkušební pokoj: monitor dostane obrázek jen tehdy, když ho zkušební projekt má.

const PREDLOHA := "res://zkouska/monitor.png"


func _ready() -> void:
	var monitor := $Monitor as MeshInstance3D
	if ResourceLoader.exists(PREDLOHA):
		(monitor.material_override as ShaderMaterial).set_shader_parameter("obraz", load(PREDLOHA))
