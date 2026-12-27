extends Control
## Skleněný panel pod obsahem. Kreslí se za rodičem, takže rodič píše text rovnou ve svém _draw.

const SHADER := preload("res://hud/sklo.gdshader")
## O kolik kreslicí plocha přesahuje panel, aby se vešel stín.
const PRESAH := 18.0

var _material := ShaderMaterial.new()


func _init(polomer: float = 14.0) -> void:
	_material.shader = SHADER
	_material.set_shader_parameter("polomer", polomer)
	material = _material
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	show_behind_parent = true
	resized.connect(_prekresli)


func nastav_parametr(nazev: StringName, hodnota: Variant) -> void:
	_material.set_shader_parameter(nazev, hodnota)


func umisti(obdelnik: Rect2) -> void:
	position = obdelnik.position
	size = obdelnik.size


func _prekresli() -> void:
	_material.set_shader_parameter("velikost", size)
	queue_redraw()


func _draw() -> void:
	_material.set_shader_parameter("velikost", size)
	draw_rect(Rect2(Vector2.ZERO, size).grow(PRESAH), Color.WHITE)


## Podloží kontejner. Ten si děti rozmístí po svém, sklo se proto vždy vrátí přes celou plochu.
func podloz(k: Container) -> void:
	k.add_child(self, false, Node.INTERNAL_MODE_FRONT)
	k.sort_children.connect(func() -> void: umisti(Rect2(Vector2.ZERO, k.size)))
