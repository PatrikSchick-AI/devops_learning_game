// Závěrečné filmové ladění nad hotovým obrazem (po tonemapperu a záři), pod HUD.
shader_type canvas_item;
render_mode unshaded;

uniform sampler2D obrazovka : hint_screen_texture, repeat_disable, filter_linear;

group_uniforms Barvy;
uniform vec3 jantar : source_color = vec3(1.0, 0.71, 0.40);
uniform vec3 petrolej : source_color = vec3(0.10, 0.37, 0.43);
uniform float teplo_svetel : hint_range(0.0, 1.0) = 0.22;
uniform float chlad_stinu : hint_range(0.0, 1.0) = 0.16;
uniform float tlumeni_stredu : hint_range(0.0, 1.0) = 0.14;
uniform float kontrast : hint_range(0.0, 1.0) = 0.16;
uniform float zdvih_stinu : hint_range(0.0, 0.05) = 0.024;

group_uniforms Objektiv;
uniform float zrno : hint_range(0.0, 0.1) = 0.022;
uniform float vineta : hint_range(0.0, 1.0) = 0.2;
uniform float barevna_vada : hint_range(0.0, 4.0) = 0.9; // pixely v rozích
uniform float doostreni : hint_range(0.0, 1.0) = 0.28;

float jas(vec3 c) {
	return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float nahoda(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}

void fragment() {
	vec2 px = SCREEN_PIXEL_SIZE;
	vec2 od_stredu = SCREEN_UV - 0.5;
	float r2 = dot(od_stredu, od_stredu) * 2.0; // v rozích 1
	// Barevná vada roste se čtvercem vzdálenosti, střed zůstává čistý.
	vec2 vada = od_stredu * r2 * barevna_vada * px * 1.6;
	vec3 stred = texture(obrazovka, SCREEN_UV).rgb;
	vec3 c = vec3(texture(obrazovka, SCREEN_UV - vada).r, stred.g, texture(obrazovka, SCREEN_UV + vada).b);

	// Doostření jen z jasu a s omezením na okolí, aby nevznikaly světlé lemy.
	float a = jas(texture(obrazovka, SCREEN_UV + vec2(px.x, 0.0)).rgb);
	float b = jas(texture(obrazovka, SCREEN_UV - vec2(px.x, 0.0)).rgb);
	float d = jas(texture(obrazovka, SCREEN_UV + vec2(0.0, px.y)).rgb);
	float e = jas(texture(obrazovka, SCREEN_UV - vec2(0.0, px.y)).rgb);
	float s = jas(stred);
	float nejmene = min(s, min(min(a, b), min(d, e)));
	float nejvic = max(s, max(max(a, b), max(d, e)));
	float ostre = clamp(s + (s * 4.0 - a - b - d - e) * doostreni * 0.5, nejmene, nejvic);
	c += ostre - s;

	float l = jas(c);
	float stiny = 1.0 - smoothstep(0.02, 0.42, l);
	float svetla = smoothstep(0.34, 0.85, l);
	float stredy = 1.0 - stiny - svetla;

	// Tlumené středy.
	c = mix(c, vec3(l), tlumeni_stredu * clamp(stredy, 0.0, 1.0));
	// Petrolej do stínů beze změny jasu; v úplné černi slábne, aby nešedla.
	c += (petrolej - jas(petrolej)) * chlad_stinu * stiny * smoothstep(0.0, 0.05, l);
	// Jantar do světel násobením, přepaly zůstávají téměř bílé.
	vec3 nasobic = jantar / jas(jantar);
	c *= mix(vec3(1.0), nasobic, teplo_svetel * svetla * (1.0 - smoothstep(0.88, 1.0, l)));

	// Kontrast po jasu, ne po kanálech: nezvyšuje sytost.
	float l2 = jas(c);
	float krivka = mix(l2, l2 * l2 * (3.0 - 2.0 * l2), kontrast);
	krivka += zdvih_stinu * (1.0 - smoothstep(0.0, 0.3, l2));
	c = max(c + (krivka - l2), vec3(0.0));

	c *= 1.0 - vineta * smoothstep(0.25, 1.15, r2);

	// Zrno 24x za vteřinu jako na filmu, ve světlech slabší.
	float snimek = mod(floor(TIME * 24.0), 97.0);
	float z = nahoda(FRAGCOORD.xy + snimek * 37.0) + nahoda(FRAGCOORD.xy - snimek * 17.0 + 71.0) - 1.0;
	c += z * zrno * (1.0 - 0.6 * smoothstep(0.3, 1.0, l));

	COLOR = vec4(clamp(c, 0.0, 1.0), 1.0);
}
