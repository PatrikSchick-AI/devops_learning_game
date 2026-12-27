// Obrys místa pod myší. Nábytek je v modelu slitý dohromady, takže se obrys nebere ze sítě, ale z hloubky obrazu:
// co leží v kvádrech místa, patří k němu, a kde to končí, tam vede čára.
shader_type spatial;
render_mode unshaded, cull_front, depth_test_disabled, fog_disabled, shadows_disabled;

uniform sampler2D hloubka : hint_depth_texture, filter_nearest, repeat_disable;
uniform mat4 obaly[3];
uniform int pocet = 0;
uniform bool skrz = false; // okno a dveře: patří k nim i to, co je za nimi vidět
uniform vec3 barva : source_color = vec3(0.5, 0.94, 0.75);
uniform float sila = 0.0;

float uvnitr(vec2 uv, mat4 z_obrazu, mat4 z_kamery) {
	vec4 v = z_obrazu * vec4(uv * 2.0 - 1.0, max(texture(hloubka, uv).r, 1e-6), 1.0);
	vec3 bod = (z_kamery * vec4(v.xyz / v.w, 1.0)).xyz;
	vec3 oko = z_kamery[3].xyz;
	for (int i = 0; i < pocet; i++) {
		vec3 b = (obaly[i] * vec4(bod, 1.0)).xyz;
		if (skrz) {
			vec3 a = (obaly[i] * vec4(oko, 1.0)).xyz;
			vec3 k1 = (-0.5 - a) / (b - a);
			vec3 k2 = (0.5 - a) / (b - a);
			vec3 od = min(k1, k2);
			vec3 po = max(k1, k2);
			if (max(max(od.x, od.y), max(od.z, 0.0)) < min(min(po.x, po.y), min(po.z, 1.0))) return 1.0;
		} else if (max(max(abs(b.x), abs(b.y)), abs(b.z)) < 0.5) return 1.0;
	}
	return 0.0;
}

void fragment() {
	vec2 px = VIEWPORT_SIZE.y / 1080.0 / VIEWPORT_SIZE;
	float tady = uvnitr(SCREEN_UV, INV_PROJECTION_MATRIX, INV_VIEW_MATRIX);
	float blizko = 0.0;
	float dal = 0.0;
	for (int i = 0; i < 8; i++) {
		vec2 smer = vec2(cos(float(i) * TAU / 8.0), sin(float(i) * TAU / 8.0)) * px;
		blizko += uvnitr(SCREEN_UV + smer * 1.6, INV_PROJECTION_MATRIX, INV_VIEW_MATRIX) / 8.0;
		dal += uvnitr(SCREEN_UV + smer * 4.5, INV_PROJECTION_MATRIX, INV_VIEW_MATRIX) / 8.0;
	}
	float cara = (1.0 - tady) * clamp(blizko * 2.0, 0.0, 1.0);
	if (skrz) cara *= 0.45; // přes okno visí břečťan, plná čára kolem každého listu by křičela
	float zare = (1.0 - tady) * dal * 0.35;
	ALBEDO = barva;
	ALPHA = clamp(max(cara * 0.85, zare) + tady * 0.012, 0.0, 1.0) * sila;
}
