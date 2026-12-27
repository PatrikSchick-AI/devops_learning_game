shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled;
// Katedrála a menší věže. Reflektory stojí na náměstí a míří vzhůru, proto kámen s výškou tmavne.
// COLOR.r: 0 kámen, 0.2 střecha, 0.4 okno, 0.6 zlacení, 0.8 plech věže; COLOR.g zastínění.
// UV jsou metry po stěně a výška nad patou.

#include "spolecne.gdshaderinc"

uniform float nasviceni = 1.0;
uniform float vyska_svetla = 46.0;
uniform float prostupnost_mlhy = 0.42;
uniform float pata = -25.0;
uniform vec3 kamen : source_color = vec3(0.72, 0.60, 0.45);

varying vec3 bod;
varying vec3 norm;
varying vec3 mistni;

void vertex() {
	bod = do_mesta((MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz);
	norm = normalize(smer_do_mesta(mat3(MODEL_MATRIX) * NORMAL));
	mistni = NORMAL;
}

void fragment() {
	vec3 kam = do_mesta(CAMERA_POSITION_WORLD);
	vec3 n = normalize(norm);
	vec3 v = normalize(bod - kam);
	float h = max(bod.y - pata, 0.0);
	float druh = floor(COLOR.r * 10.0 + 0.5);
	float zrno = texture(sum, UV * 0.06).r;
	float kvadry = texture(sum, UV * vec2(0.4, 0.9)).r;
	vec3 zaklad = kamen * mix(0.72, 1.18, zrno) * mix(0.85, 1.12, kvadry);
	float lesk = 0.05;
	vec3 vlastni = vec3(0.0);
	if (druh > 7.0) {
		zaklad = vec3(0.035, 0.046, 0.052);
		lesk = 0.12;
	} else if (druh > 5.0) {
		zaklad = vec3(0.9, 0.6, 0.18);
	} else if (druh > 3.0) {
		zaklad = vec3(0.030, 0.026, 0.028);
		vlastni = vec3(1.0, 0.42, 0.12) * 0.09 * umele() * jas;
	} else if (druh > 1.0) {
		zaklad = vec3(0.050, 0.046, 0.050) * mix(0.7, 1.3, zrno);
		lesk = 0.2;
	}
	vec3 svetlo = svetlo_oblohy(n) * COLOR.g;
	// Dva hlavní reflektory zepředu ze stran a slabší protisvětlo; výsledkem jsou čitelné hrany opěráků.
	vec3 mi = normalize(mistni);
	float smerove = 1.25 * max(dot(n, normalize(vec3(-0.62, -0.42, 0.66))), 0.0);
	smerove += 0.26 * max(dot(n, normalize(vec3(0.85, -0.45, 0.25))), 0.0);
	smerove += 0.03;
	float zdola = 0.13 + 1.2 * exp(-h / vyska_svetla);
	// Ochoz věže má vlastní slabší světla.
	zdola += 0.32 * exp(-pow((h - 60.0) / 5.0, 2.0));
	// Na střechu a jehlanec dopadne jen zlomek světla, zůstávají tmavé proti nebi.
	zdola *= druh > 0.5 && druh < 3.0 || druh > 7.0 ? 0.35 : 1.0;
	svetlo += vec3(1.0, 0.60, 0.085) * 6.8 * smerove * zdola * COLOR.g * mix(0.75, 1.2, zrno) * nasviceni * umele() * jas;
	vec3 c = zaklad * svetlo + vlastni * nasviceni;
	vec3 r = reflect(v, n);
	float fres = 0.04 + 0.96 * pow(1.0 - clamp(-dot(v, n), 0.0, 1.0), 5.0);
	c += mix(barva_obzoru(0.2), barva_zenitu(), clamp(r.y * 1.6, 0.0, 1.0)) * fres * lesk;
	// Věžní jehlanec drží siluetu proti světlé obloze, proto ho mlha zakryje méně než kámen.
	ALBEDO = ovzdusi(c, vec3(0.0), bod, kam, prostupnost_mlhy * (druh > 7.0 ? 0.6 : 1.0));
}
