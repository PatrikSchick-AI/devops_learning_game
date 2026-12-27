shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled, cull_disabled;
// Pozadí za městem: večerní mraky, vzdálené kopce s roztroušenými světly.

#include "spolecne.gdshaderinc"

varying vec3 bod;

void vertex() {
	bod = do_mesta((MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz);
}

void fragment() {
	vec3 kam = do_mesta(CAMERA_POSITION_WORLD);
	vec3 s = normalize(bod - kam);
	float az = s.x / -s.z;
	float el = s.y / -s.z;
	vec3 c = obloha(s);
	float px = max(fwidth(el), 1e-6);
	// Tři hřebeny za sebou, každý bližší je tmavší.
	for (int i = 0; i < 3; i++) {
		float f = float(i);
		float hreben = 0.0165 - f * 0.0035 + (0.014 - f * 0.002) * (texture(sum, vec2(az * (0.55 + f * 0.35) + f * 0.31, 0.13 + f * 0.27)).r - 0.35);
		hreben += 0.0011 * (texture(sum, vec2(az * 9.0, f * 0.2)).r - 0.5);
		float k = clamp((hreben - el) / px + 0.5, 0.0, 1.0);
		vec3 kopec = barva_obzoru(az) * (0.66 - f * 0.13);
		// Sídliště na kopcích: shluky drobných oken.
		vec2 g = vec2(az * 470.0 + el * 90.0, el * 640.0);
		float h = nahoda(floor(g) + f * 71.0);
		float shluk = smoothstep(0.44, 0.66, texture(sum, vec2(az * 2.3 + f * 0.4, el * 7.0)).r);
		vec2 q = fract(g) - 0.5;
		float tecka = exp(-dot(q, q) * 17.0) * step(h, 0.42 * shluk);
		kopec += mix(BARVA_LAMP, vec3(1.0, 0.72, 0.42), fract(h * 37.0)) * tecka * umele() * 2.6 * jas * (0.4 + fract(h * 91.0));
		c = mix(c, kopec, k);
	}
	c += barva_obzoru(az) * 0.5 * provazy(s, 900.0);
	ALBEDO = c;
}
