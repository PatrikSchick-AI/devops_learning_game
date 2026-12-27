class_name Zastin
extends RefCounted
## Měkký stín pod postavami. Postavu popisuje několik koulí, shadery povrchů si z nich dopočítají přistínění (zastin.gdshaderinc).

const SKUPIN := 4  # v každém globálním parametru jsou čtyři koule

## Všechny koule všech postav najednou, nejvýš šestnáct: xyz místo ve světě, w poloměr. Volá se každý snímek, kdy se postava pohne.
static func nastav(koule: Array[Vector4]) -> void:
	for s in SKUPIN:
		var m := Projection(Vector4.ZERO, Vector4.ZERO, Vector4.ZERO, Vector4.ZERO)
		for i in mini(4, koule.size() - s * 4): m[i] = koule[s * 4 + i]
		RenderingServer.global_shader_parameter_set(StringName("zastin_%d" % s), m)
