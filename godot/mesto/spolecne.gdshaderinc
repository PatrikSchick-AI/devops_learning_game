// Společný základ města: převod souřadnic, obloha, mlha a provazy deště.
// Město se nesvítí žádným světlem ze scény, všechno se počítá tady, aby na bytě nezáviselo.
// "Městské" souřadnice jsou v metrech, počátek je v oku výchozí kamery, y = 0 je obzor.

global uniform float noc;	// 0 den, 0.7 soumrak v 19:42, 1 hluboká noc
global uniform float dest;	// 0 sucho, 1 plný déšť

uniform vec3 oko = vec3(2.86, 3.12, 3.2);
uniform float meritko = 0.5;
uniform float sklon = 0.162;
uniform float zem = -24.0;
uniform float jas = 1.0;
uniform float rozsviceno : hint_range(0.0, 1.0) = 0.3;
// Osa ulice: x = ulice.x + ulice.y * vzdálenost, ulice.z je polovina šířky mezi domy.
uniform vec3 ulice = vec3(-4.0, 0.1, 6.5);
uniform sampler2D sum : repeat_enable, filter_linear_mipmap;

const float ROZESTUP_LAMP = 26.0;
const float VYSKA_LAMP = 5.6;
const float ROZESTUP_AUT = 82.0;
const float DELKA_JIZDY = 984.0;	// 12 aut v jednom směru
const float ZACATEK_JIZDY = 40.0;

vec3 do_mesta(vec3 svet) {
	vec3 p = (svet - oko) / meritko;
	p.y -= sklon * p.z;
	return p;
}

vec3 smer_do_mesta(vec3 v) {
	v.y -= sklon * v.z;
	return v;
}

float nahoda(vec2 p) {
	uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
	uint n = (q.x ^ q.y) * 1597334673u;
	n ^= n >> 15u;
	n *= 2246822519u;
	n ^= n >> 13u;
	return float(n) * (1.0 / 4294967295.0);
}

// Přesný průměr obdélníkové funkce přes šířku pixelu: drobná okna v dálce pak neblikají.
float pruh(float x, float pul, float pixel) {
	return clamp((x + pul) / pixel + 0.5, 0.0, 1.0) - clamp((x - pul) / pixel + 0.5, 0.0, 1.0);
}

vec3 podle_noci(vec3 den, vec3 soumrak, vec3 tma) {
	return noc < 0.7 ? mix(den, soumrak, smoothstep(0.0, 0.7, noc)) : mix(soumrak, tma, smoothstep(0.7, 1.0, noc));
}

// Kolik svítí lampy a okna; ve dne nic.
float umele() {
	return smoothstep(0.25, 0.62, noc);
}

vec3 barva_zenitu() {
	return podle_noci(vec3(0.42, 0.50, 0.60), vec3(0.026, 0.074, 0.235), vec3(0.006, 0.010, 0.026)) * jas;
}

// Obloha u obzoru podle azimutu. Vpravo za katedrálou je protržená, vlevo těžká mračna.
vec3 barva_obzoru(float az) {
	float svetlina = exp(-pow((az - 0.25) / 0.17, 2.0));
	vec3 temna = podle_noci(vec3(0.44, 0.50, 0.57), vec3(0.028, 0.060, 0.160), vec3(0.016, 0.018, 0.030));
	vec3 svetla = podle_noci(vec3(0.62, 0.70, 0.80), vec3(0.150, 0.420, 1.450), vec3(0.022, 0.028, 0.055));
	return mix(temna, svetla, svetlina) * jas;
}

vec3 obloha(vec3 smer) {
	float dal = max(-smer.z, 0.05);
	float az = smer.x / dal;
	float el = smer.y / dal;
	float t = TIME * 0.0012;
	vec2 p = vec2(az * 1.5 + t, el * 3.4);
	// Kladný posun mipmapy mraky změkčí; ostré okraje by v dešti nebyly vidět.
	float kr = texture(sum, p * vec2(0.55, 0.9), 2.5).r;
	float mrak = texture(sum, p + vec2(kr * 0.30, kr * 0.16 - t), 3.4).r;
	mrak = mix(mrak, texture(sum, p * 2.3 + vec2(-t * 2.0, kr * 0.5), 2.8).r, 0.30);
	vec3 obzor = barva_obzoru(az + (kr - 0.5) * 0.16);
	vec3 c = mix(obzor, barva_zenitu() * 1.5, smoothstep(0.02, 0.42, el));
	c *= mix(1.40, 0.46, smoothstep(0.28, 0.74, mrak));
	// Vzdálené dešťové závoje visí z mraků k obzoru.
	float zavoj = texture(sum, vec2(az * 3.1 + el * 0.7 + t * 3.0, el * 0.35)).r;
	c *= 1.0 - dest * 0.45 * smoothstep(0.42, 0.7, zavoj) * smoothstep(0.16, 0.0, el);
	// Zář města odražená od spodku mraků.
	c += vec3(0.85, 0.42, 0.15) * 0.030 * umele() * exp(-max(el, 0.0) * 26.0) * jas;
	return c;
}

// Provazy deště ve třech hloubkách. Počítají se rovnou v barvě města, protože průhledné
// částice by se do obrazu za sklem nedostaly (obraz se snímá před průhlednými předměty).
float provazy(vec3 smer, float vzdal) {
	if (dest < 0.01) {
		return 0.0;
	}
	float az = smer.x / max(-smer.z, 0.05);
	float el = smer.y / max(-smer.z, 0.05);
	float soucet = 0.0;
	for (int i = 0; i < 3; i++) {
		float l = i == 0 ? 11.0 : (i == 1 ? 24.0 : 52.0);
		if (l > vzdal) {
			break;
		}
		vec2 p = vec2(az, el) * l;
		p.x += p.y * (0.10 + 0.03 * float(i));
		vec2 b = vec2(0.10 + 0.04 * float(i), 1.5);
		float sloupec = floor(p.x / b.x);
		float h = nahoda(vec2(sloupec, float(i) * 17.0));
		float y = p.y / b.y + TIME * (5.6 + h * 1.2) + h * 31.0;
		float h2 = nahoda(vec2(sloupec + 91.0, floor(y)));
		float px = (fract(p.x / b.x) - 0.25 - h2 * 0.5) * b.x;
		float w = max(fwidth(az) * l, 0.0005);
		float s = pruh(px, 0.0032, w);
		float fy = fract(y);
		s *= smoothstep(0.0, 0.25, fy) * smoothstep(0.50, 0.40, fy);
		soucet += s * step(h2, dest * 0.72) * (0.55 + 0.45 * h);
	}
	return soucet;
}

// Mlha řídne s výškou; u země ji zbarvují lampy do jantarova. `zdroj` je vlastní světlo (okna, lampy):
// mlhou proráží dál než osvětlené plochy, protože je mnohem jasnější než ona.
vec3 ovzdusi(vec3 barva, vec3 zdroj, vec3 bod, vec3 kam, float prostup) {
	vec3 v = bod - kam;
	float d = length(v);
	vec3 s = v / d;
	float vyska = 30.0;
	float y0 = max(kam.y - zem, 0.0);
	float y1 = max(bod.y - zem, 0.0);
	float dy = y1 - y0;
	float hust = abs(dy) < 0.5 ? exp(-y0 / vyska) : vyska * (exp(-y0 / vyska) - exp(-y1 / vyska)) / dy;
	float chomac = texture(sum, bod.xz * 0.0011 + vec2(TIME * 0.002, 0.0)).r;
	// Blízké střechy zůstanou tmavé a ostré, závoj houstne až za prvními bloky.
	float tau = d * d / (d + 700.0) * (1.0 / 1750.0 + hust / 640.0) * (0.55 + 0.45 * dest) * (0.45 + 1.1 * chomac) * prostup;
	float T = exp(-tau);
	float az = s.x / max(-s.z, 0.05);
	vec3 mlha = mix(barva_obzoru(az), barva_zenitu(), 0.25) * 0.72;
	float ctvrt = texture(sum, bod.xz * 0.0031 + 0.37).r;
	mlha += vec3(1.0, 0.52, 0.15) * 0.42 * jas * umele() * exp(-y1 / 15.0) * smoothstep(0.40, 0.74, ctvrt);
	vec3 c = barva * T + zdroj * pow(T, 0.45) + mlha * (1.0 - T);
	return c + (mlha * 0.55 + c * 0.25) * provazy(s, d);
}

// Rozptýlené světlo oblohy podle sklonu plochy. Světlejší nebe je vzadu vpravo,
// takže průčelí k nám zůstávají v siluetě a střechy lehce svítí modře.
vec3 svetlo_oblohy(vec3 n) {
	float nahoru = n.y * 0.5 + 0.5;
	vec3 e = barva_zenitu() * mix(0.17, 0.74, nahoru);
	e += barva_obzoru(0.25) * 0.55 * max(dot(n, normalize(vec3(0.42, 0.45, -0.78))), 0.0);
	return e;
}

// Jen část pořadí má auto, ať doprava působí večerně a ne jako kolona.
float jede_auto(float i, float pruh_jizdy) {
	return step(nahoda(vec2(i * 3.0 + 1.0, 21.0 + pruh_jizdy)), 0.62);
}

float poloha_auta(float i, float pruh_jizdy) {
	float skok = (nahoda(vec2(i, 5.0 + pruh_jizdy)) - 0.5) * 0.7;
	float smer = pruh_jizdy > 0.0 ? 1.0 : -1.0;
	return ZACATEK_JIZDY + mod((i + skok) * ROZESTUP_AUT + smer * TIME * 8.5, DELKA_JIZDY);
}

const vec3 BARVA_LAMP = vec3(1.0, 0.53, 0.105);
