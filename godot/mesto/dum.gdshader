shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled;
// Domy i drobnosti na střechách. Druh povrchu nese COLOR.r (po desetinách), COLOR.g je zastínění.
// 0 zeď s okny, 1 štít bez oken, 2 střešní tašky, 3 římsa, 4 cihla komína, 5 plech, 6 samostatné okno.
// INSTANCE_CUSTOM: x semínko, y odstín omítky, z odstín střechy, w podíl rozsvícených oken.

#include "spolecne.gdshaderinc"

varying vec3 bod;
varying vec3 norm;
varying flat vec4 inst;
varying flat float druh;

void vertex() {
	bod = do_mesta((MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz);
	norm = normalize(smer_do_mesta(MODEL_MATRIX[0].xyz * NORMAL.x + MODEL_MATRIX[1].xyz * NORMAL.y + MODEL_MATRIX[2].xyz * NORMAL.z));
	inst = INSTANCE_CUSTOM;
	druh = floor(COLOR.r * 10.0 + 0.5);
}

vec3 omitka(float h) {
	vec3 a = vec3(0.42, 0.34, 0.22);
	if (h < 0.22) a = vec3(0.46, 0.41, 0.34);
	else if (h < 0.40) a = vec3(0.38, 0.27, 0.20);
	else if (h < 0.56) a = vec3(0.30, 0.31, 0.30);
	else if (h < 0.74) a = vec3(0.50, 0.40, 0.25);
	return a * (0.65 + 0.5 * fract(h * 13.7));
}

vec3 krytina(float h) {
	// Většina střech je z pálených tašek, část z břidlice nebo plechu.
	vec3 a = vec3(0.185, 0.080, 0.050);
	if (h > 0.72) a = vec3(0.075, 0.080, 0.092);
	else if (h > 0.55) a = vec3(0.115, 0.062, 0.050);
	return a * (0.7 + 0.6 * fract(h * 7.3));
}

// Pokoj za sklem: lampa pod stropem, závěsy po stranách, občas zatažená roleta.
vec3 rozsviceny_pokoj(vec2 f, vec2 pul, vec2 id, float s) {
	float a = nahoda(id * 3.0 + s * 911.0 + 5.0);
	float b = nahoda(id * 7.0 + s * 577.0 + 9.0);
	vec3 teplo = mix(vec3(1.0, 0.43, 0.045), vec3(1.0, 0.64, 0.17), a * b + 0.10);
	if (b > 0.93) teplo = vec3(0.42, 0.62, 1.0) * 0.6;
	vec2 q = f / pul;
	float lampa = exp(-dot(q - vec2(a - 0.5, 0.55), q - vec2(a - 0.5, 0.55)) * 1.1);
	float zaves = mix(1.0, 0.45, smoothstep(0.35, 0.95, abs(q.x)) * step(0.35, b));
	float roleta = b < 0.2 ? mix(1.0, 0.42, smoothstep(0.02, 0.0, 0.15 - q.y)) : 1.0;
	// Slabší okna jsou zároveň oranžovější, jako stolní lampa proti stropnímu světlu.
	float sila = mix(0.9, 4.2, a * b + 0.12);
	return teplo * (0.30 + 1.7 * lampa) * zaves * roleta * sila;
}

void fragment() {
	vec3 kam = do_mesta(CAMERA_POSITION_WORLD);
	vec3 v = normalize(bod - kam);
	vec3 n = normalize(norm);
	vec2 pix = max(fwidth(UV), vec2(1e-4));
	float hrubost = texture(sum, UV * 0.045 + inst.x * 7.0).r;
	float spina = texture(sum, vec2(UV.x * 0.21, UV.y * 0.022) + inst.x * 3.0).r;
	vec3 zaklad;
	vec3 vlastni = vec3(0.0);
	float lesk = 0.0;
	float nad_zemi = max(bod.y - zem, 0.0);

	if (druh < 0.5) {
		zaklad = omitka(inst.y) * mix(0.72, 1.12, spina);
		float sloupcu = max(floor((UV2.x - 0.6) / 2.55), 1.0);
		float pater = max(floor((UV2.y - 0.7) / 3.45), 1.0);
		vec2 krok = vec2(UV2.x / sloupcu, (UV2.y - 0.7) / pater);
		vec2 g = vec2(UV.x, UV.y - 0.25) / krok;
		vec2 id = floor(g);
		vec2 f = (fract(g) - 0.5) * krok;
		vec2 pul = vec2(0.58, 0.98 - 0.05 * id.y);
		if (id.y > -0.5 && id.y < pater - 0.5) {
			float sambrana = pruh(f.x, pul.x + 0.17, pix.x) * pruh(f.y - 0.06, pul.y + 0.24, pix.y);
			zaklad = mix(zaklad, zaklad * 1.55 + 0.02, sambrana);
			// Nadokenní římsa vrhá pod sebe stín.
			zaklad *= 1.0 - 0.5 * pruh(f.x, pul.x + 0.22, pix.x) * pruh(f.y - pul.y - 0.38, 0.06, pix.y);
			float okno = pruh(f.x, pul.x, pix.x) * pruh(f.y, pul.y, pix.y);
			float sklo = pruh(abs(f.x) - pul.x * 0.5, pul.x * 0.5 - 0.075, pix.x);
			float pric = pul.y * 0.33;
			sklo *= pruh(f.y - (pric + pul.y) * 0.5, (pul.y - pric) * 0.5 - 0.07, pix.y) + pruh(f.y + (pul.y - pric) * 0.5, (pul.y + pric) * 0.5 - 0.07, pix.y);
			// Sousední okna patří často k jednomu bytu, proto se rozsvěcejí i po dvojicích.
			float byt = nahoda(vec2(floor(id.x * 0.5 + inst.x), id.y) + inst.x * 613.0);
			float okn = nahoda(id + inst.x * 379.0);
			float sviti = step(min(byt * 1.5, okn), rozsviceno * inst.w * 0.85) * umele();
			vec3 ram = vec3(0.30, 0.28, 0.25);
			zaklad = mix(zaklad, ram * 0.5, okno);
			vec3 odraz = barva_zenitu() * (0.20 + 0.25 * okn) + barva_obzoru(0.1) * 0.05;
			zaklad = mix(zaklad, vec3(0.012), sklo);
			vlastni += odraz * sklo * (1.0 - sviti);
			vlastni += rozsviceny_pokoj(f, pul, id, inst.x) * sklo * sviti * jas;
			vlastni += BARVA_LAMP * 0.05 * sviti * (okno - sklo) * jas;
		}
		// Pásová římsa mezi přízemím a patrem a sokl.
		zaklad *= 1.0 + 0.45 * pruh(UV.y - 4.0, 0.16, pix.y) - 0.35 * pruh(UV.y - 3.74, 0.10, pix.y);
	} else if (druh < 1.5) {
		zaklad = omitka(inst.y) * 0.72 * mix(0.6, 1.15, spina);
	} else if (druh < 2.5) {
		zaklad = krytina(inst.z) * mix(0.40, 1.65, hrubost) * mix(0.70, 1.25, spina);
		// Řady tašek: tmavá spára a světlejší mokrá hrana.
		float rada = UV.y / 0.34;
		float fy = (fract(rada) - 0.5) * 0.34;
		float posun = mod(floor(rada), 2.0) * 0.13;
		float fx = (fract((UV.x + posun) / 0.26) - 0.5) * 0.26;
		float tas = nahoda(vec2(floor((UV.x + posun) / 0.26), floor(rada)) + inst.x * 97.0);
		float detail = clamp(1.4 - pix.y / 0.17, 0.0, 1.0);
		zaklad *= 1.0 + detail * (0.9 * tas - 0.45);
		zaklad *= 1.0 - 0.55 * pruh(fy + 0.14, 0.035, pix.y);
		zaklad *= 1.0 - 0.30 * detail * pruh(fx + 0.115, 0.015, pix.x);
		lesk = 0.20 + 0.16 * detail * tas;
	} else if (druh < 3.5) {
		zaklad = omitka(inst.y) * 1.25;
		lesk = 0.12;
	} else if (druh < 4.5) {
		zaklad = mix(vec3(0.20, 0.105, 0.075), vec3(0.30, 0.27, 0.23), step(0.55, fract(inst.x * 5.0)));
		zaklad *= mix(0.6, 1.2, hrubost) * (1.0 - 0.3 * pruh((fract(UV.y / 0.3) - 0.5) * 0.3, 0.03, pix.y));
	} else if (druh < 5.5) {
		zaklad = vec3(0.075, 0.082, 0.088);
		lesk = 0.35;
	} else {
		// Okno vikýře nebo střešní okno: UV jde od 0 do 1, rozměr je v UV2.
		vec2 f = (UV - 0.5) * UV2;
		vec2 p2 = pix * UV2;
		float sklo = pruh(abs(f.x) - UV2.x * 0.25, UV2.x * 0.25 - 0.07, p2.x) * pruh(f.y, UV2.y * 0.5 - 0.09, p2.y);
		float h = nahoda(floor(vec2(inst.x * 9973.0, UV2.x * 310.0 + UV2.y * 970.0)));
		float sviti = step(h, rozsviceno * inst.w * 1.15) * umele();
		zaklad = vec3(0.13, 0.12, 0.11) * (1.0 - sklo);
		vlastni = mix(barva_zenitu() * 0.42, rozsviceny_pokoj(f, UV2 * 0.5, vec2(1.0), inst.x) * jas, sviti) * sklo;
	}

	vec3 svetlo = svetlo_oblohy(n) * COLOR.g;
	// Lampy z ulice osvětlují spodek průčelí, u hlavní ulice po jednotlivých kuželech.
	float pres = (bod.x - ulice.x + ulice.y * bod.z);
	float u_ulice = smoothstep(ulice.z + 4.0, ulice.z, abs(pres)) * step(0.3, abs(n.x));
	float od_lampy = (fract(-bod.z / ROZESTUP_LAMP) - 0.5) * ROZESTUP_LAMP;
	float kuzel = 2.6 / (1.0 + od_lampy * od_lampy * 0.05 + pow(nad_zemi - VYSKA_LAMP, 2.0) * 0.035);
	float ctvrt = texture(sum, bod.xz * 0.0031 + 0.37).r;
	float zespoda = exp(-nad_zemi / 5.5) * (0.35 + 1.3 * smoothstep(0.35, 0.7, ctvrt));
	svetlo += BARVA_LAMP * umele() * jas * mix(zespoda * 0.85, kuzel, u_ulice) * max(0.35, 1.0 - n.y);
	vec3 c = zaklad * svetlo;
	// Vzdálená okna jsou menší než pixel; přisvícení nahrazuje oslnění, které by oko vidělo.
	vlastni *= 1.0 + min(length(bod.xz), 1300.0) / 600.0;

	// Mokrý povrch zrcadlí oblohu; zrcadlený směr míří u střech vzhůru, u hřebenů k obzoru.
	vec3 r = reflect(v, n);
	float fres = 0.04 + 0.96 * pow(1.0 - clamp(-dot(v, n), 0.0, 1.0), 5.0);
	vec3 zrcadlo = mix(barva_obzoru(r.x / max(-r.z, 0.35)), barva_zenitu() * 1.4, clamp(r.y * 1.6, 0.0, 1.0)) * smoothstep(-0.25, 0.15, r.y);
	c += zrcadlo * fres * lesk * (0.35 + 0.65 * dest) * mix(0.5, 1.2, hrubost);

	ALBEDO = ovzdusi(c, vlastni, bod, kam, 1.0);
}
