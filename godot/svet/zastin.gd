class_name Zastin
extends RefCounted
## Měkký stín pod postavami. Postavu popisuje několik koulí, shadery povrchů si z nich dopočítají přistínění (zastin.gdshaderinc).

const SKUPIN := 4  # v každém globálním parametru jsou čtyři koule

static var _zalozeno := false


## Parametry patří do project.godot. Zkušební projekty, které je tam nemají, je dostanou tady, bez nich by se povrchy nepřeložily.
static func zaloz() -> void:
	if _zalozeno: return
	_zalozeno = true
	if not ProjectSettings.has_setting("shader_globals/dvere"): RenderingServer.global_shader_parameter_add(&"dvere", RenderingServer.GLOBAL_VAR_TYPE_FLOAT, 1.0)
	for s in SKUPIN:
		if not ProjectSettings.has_setting("shader_globals/zastin_%d" % s): RenderingServer.global_shader_parameter_add(StringName("zastin_%d" % s), RenderingServer.GLOBAL_VAR_TYPE_MAT4, Projection(Vector4.ZERO, Vector4.ZERO, Vector4.ZERO, Vector4.ZERO))


## Všechny koule všech postav najednou, nejvýš šestnáct: xyz místo ve světě, w poloměr. Volá se každý snímek, kdy se postava pohne.
static func nastav(koule: Array[Vector4]) -> void:
	for s in SKUPIN:
		var m := Projection(Vector4.ZERO, Vector4.ZERO, Vector4.ZERO, Vector4.ZERO)
		for i in mini(4, koule.size() - s * 4): m[i] = koule[s * 4 + i]
		RenderingServer.global_shader_parameter_set(StringName("zastin_%d" % s), m)
