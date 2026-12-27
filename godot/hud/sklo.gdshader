shader_type canvas_item;
// Matné sklo: rozostřené pozadí, grafitový nádech, tenký světlý okraj a měkký stín v jednom průchodu,
// aby každý panel stál jeden draw call.

uniform sampler2D obrazovka : hint_screen_texture, filter_linear_mipmap;
uniform vec2 velikost = vec2(100.0, 100.0);
uniform float polomer = 14.0;
uniform vec4 nadech : source_color = vec4(0.055, 0.071, 0.09, 0.8);
uniform vec4 obrys : source_color = vec4(0.82, 0.88, 0.95, 0.22);
uniform float stin = 0.3;
uniform float rozostreni = 3.0;
// Šířka rozplynutí hrany; 0 = ostrá hrana. Větší hodnotu používá podklad bez rámečku.
uniform float mekkost = 0.0;

varying vec2 misto;

void vertex() {
	misto = VERTEX - velikost * 0.5;
}

float obdelnik(vec2 p, vec2 pul, float r) {
	vec2 q = abs(p) - pul + r;
	return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

void fragment() {
	float d = obdelnik(misto, velikost * 0.5, polomer);
	float hrana = max(fwidth(d), 0.001);
	float uvnitr = 1.0 - smoothstep(-hrana * 0.5 - mekkost, hrana * 0.5 + mekkost, d);

	// Několik vzorků z vyšší mipmapy, jinak by rozostření bylo kostičkované.
	vec2 px = SCREEN_PIXEL_SIZE * pow(2.0, rozostreni) * 0.75;
	vec3 pozadi = textureLod(obrazovka, SCREEN_UV, rozostreni).rgb * 2.0;
	pozadi += textureLod(obrazovka, SCREEN_UV + vec2(px.x, px.y), rozostreni).rgb;
	pozadi += textureLod(obrazovka, SCREEN_UV + vec2(-px.x, px.y), rozostreni).rgb;
	pozadi += textureLod(obrazovka, SCREEN_UV + vec2(px.x, -px.y), rozostreni).rgb;
	pozadi += textureLod(obrazovka, SCREEN_UV + vec2(-px.x, -px.y), rozostreni).rgb;
	pozadi /= 6.0;

	vec3 barva = mix(pozadi, nadech.rgb, nadech.a);
	// Jemný odlesk shora dodá ploše objem.
	barva += vec3(0.028) * (1.0 - clamp((misto.y + velikost.y * 0.5) / velikost.y, 0.0, 1.0));
	float linka = smoothstep(-1.6 - hrana, -1.6, d);
	barva = mix(barva, obrys.rgb, linka * obrys.a);

	float ds = max(obdelnik(misto - vec2(0.0, 4.0), velikost * 0.5, polomer), 0.0);
	float s = stin * exp(-ds * ds / 70.0);
	float a = uvnitr + s * (1.0 - uvnitr);
	COLOR = vec4(barva * uvnitr / max(a, 0.001), a * COLOR.a);
}
