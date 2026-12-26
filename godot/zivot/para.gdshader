// Pára nad hrnkem: proužky z šumu na billboardu, který se otáčí jen kolem svislé osy.
// Šum místo částic, aby nikde nebyla ostrá hrana ani viditelný jednotlivý obláček.
shader_type spatial;
render_mode unshaded, blend_mix, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform vec3 barva : source_color = vec3(0.80, 0.82, 0.86);
uniform float hustota : hint_range(0.0, 1.0) = 0.30;
uniform float rychlost = 0.32;
uniform float faze = 0.0;

float nahoda(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float sum_hodnot(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(nahoda(i), nahoda(i + vec2(1.0, 0.0)), f.x),
		mix(nahoda(i + vec2(0.0, 1.0)), nahoda(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbm(vec2 p) {
	return sum_hodnot(p) * 0.57 + sum_hodnot(p * 2.03 + 17.0) * 0.29 + sum_hodnot(p * 4.01 + 41.0) * 0.14;
}

void vertex() {
	// Svislá osa zůstává světová, čtverec se natáčí ke kameře.
	vec3 stred = MODEL_MATRIX[3].xyz;
	vec3 ke_kamere = INV_VIEW_MATRIX[3].xyz - stred;
	vec3 vpravo = normalize(cross(vec3(0.0, 1.0, 0.0), ke_kamere));
	vec3 vpred = cross(vpravo, vec3(0.0, 1.0, 0.0));
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(vec4(vpravo, 0.0), vec4(0.0, 1.0, 0.0, 0.0), vec4(vpred, 0.0), vec4(stred, 1.0));
}

void fragment() {
	float vyska = 1.0 - UV.y;
	float t = TIME * rychlost + faze;
	// Vlnění sílí s výškou, u hladiny pára vychází rovně.
	float ohyb = (fbm(vec2(vyska * 2.2 - t, faze * 3.1)) - 0.5) * 0.75 * vyska;
	float x = UV.x - 0.5 - ohyb;
	float sirka = mix(0.10, 0.27, vyska);
	float sloup = exp(-pow(x / sirka, 2.0) * 1.8);
	float chomace = fbm(vec2(x * 7.0 + faze * 5.0, vyska * 4.5 - t * 2.1));
	chomace = smoothstep(0.34, 0.78, chomace);
	float konce = smoothstep(0.0, 0.14, vyska) * (1.0 - smoothstep(0.45, 1.0, vyska));
	float kraje = smoothstep(0.5, 0.32, abs(UV.x - 0.5));
	ALBEDO = barva;
	ALPHA = clamp(sloup * chomace * konce * kraje * hustota * 1.6, 0.0, 1.0);
}
