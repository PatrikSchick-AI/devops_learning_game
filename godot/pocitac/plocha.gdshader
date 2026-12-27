shader_type canvas_item;
// Tapeta plochy: rozostřená světla města za deštivým oknem, stejná nálada jako výhled z bytu.

uniform vec2 velikost = vec2(1860.0, 1028.0);

float nahoda(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void fragment() {
	vec2 p = UV * vec2(velikost.x / velikost.y, 1.0);
	vec3 barva = mix(vec3(0.035, 0.062, 0.105), vec3(0.012, 0.018, 0.028), smoothstep(0.0, 1.0, UV.y));
	barva += vec3(0.02, 0.05, 0.065) * exp(-6.0 * pow(UV.y - 0.55, 2.0) * 6.0);
	// Tři vrstvy světel od drobných vzdálených po velká blízká.
	for (int v = 0; v < 3; v++) {
		float mrizka = 5.0 + float(2 - v) * 4.0;
		vec2 bunka = floor(p * mrizka);
		for (int x = -1; x <= 1; x++) {
			for (int y = -1; y <= 1; y++) {
				vec2 b = bunka + vec2(float(x), float(y));
				float n = nahoda(b + float(v) * 17.0);
				vec2 stred = (b + 0.5 + 0.7 * (vec2(nahoda(b + 3.1), nahoda(b + 7.7)) - 0.5)) / mrizka;
				float r = (0.16 + 0.22 * nahoda(b + 11.3)) / mrizka;
				float kruh = smoothstep(r, r * 0.82, length(p - stred));
				float pas = exp(-14.0 * pow(stred.y - 0.6, 2.0));
				vec3 svetlo = mix(vec3(1.0, 0.62, 0.26), vec3(0.42, 0.85, 0.78), step(0.72, nahoda(b + 5.5)));
				barva += svetlo * kruh * step(0.55, n) * pas * (0.05 + 0.05 * float(v));
			}
		}
	}
	COLOR = vec4(barva, COLOR.a);
}
