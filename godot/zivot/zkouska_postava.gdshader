// Jen pro zkušební scénu: válec místo postavy s dýcháním.
shader_type spatial;
#include "res://zivot/dychani.gdshaderinc"

uniform vec3 barva : source_color = vec3(0.55, 0.38, 0.12);

void vertex() {
	VERTEX = dychej(VERTEX, vec2(0.0), TIME, 0.2, -0.65, 0.65);
}

void fragment() {
	ALBEDO = barva;
	ROUGHNESS = 0.85;
}
