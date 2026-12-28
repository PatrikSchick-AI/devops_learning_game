// Opotřebení povrchů v bytě. Kde co je, říká maska spočítaná v Blenderu (smer/blender/opotrebeni.py): R špína, G hrany, B prach, A ohmat.
// Jak to vypadá zblízka, dodá kresba, která se opakuje po povrchu: R skvrny, G zrno, B otisky a tahy hadru, A škrábance.
// Co který povrch snese, je v opotrebeni.gd.
global uniform vec2 opotrebeni; // x špína, prach a odřené hrany, y nerovný lesk; (0, 0) = byt jako nový
uniform sampler2D maska : hint_default_black, filter_linear, repeat_disable;
uniform sampler2D kresba : hint_default_black, filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec3 barva_spiny = vec3(0.46, 0.37, 0.27); // čím se barva v koutech násobí
uniform float spina = 0.0;
uniform float prach = 0.0;
uniform float odreni = 0.0;
uniform vec3 pod_povrchem = vec3(0.4, 0.27, 0.16); // co vykoukne na odřené hraně
uniform float drsnost_pod = 0.6;
uniform float seslapani = 0.0; // kde se sahá a šlape: kladné zmatní a zesvětlí, záporné vyhladí
uniform float skvrny_lesku = 0.0;
uniform float otisky = 0.0;
uniform float skrabance = 0.0;

const vec3 BARVA_PRACHU = vec3(0.26, 0.235, 0.205);
const float DLAZDICE = 0.55; // metrů na jedno opakování kresby
const float VELKA_DLAZDICE = 2.3; // druhé čtení, pootočené a hrubší: rozbije opakování toho prvního

varying vec3 na_veci; // poloha a směr na věci samotné, aby se kresba na dveřích a židli nehýbala
varying vec3 kolmo_na_veci;

void kresba_z(vec2 p, vec2 dx, vec2 dy, float vaha, inout vec4 zblizka, inout float zdalky) {
	const mat2 POOTOCENI = mat2(vec2(0.819, 0.574), vec2(-0.574, 0.819));
	zblizka += textureGrad(kresba, p / DLAZDICE, dx / DLAZDICE, dy / DLAZDICE) * vaha;
	zdalky += textureGrad(kresba, POOTOCENI * p / VELKA_DLAZDICE + 0.37, POOTOCENI * dx / VELKA_DLAZDICE, POOTOCENI * dy / VELKA_DLAZDICE).r * vaha;
}

// Kresba v místě, kde se zrovna kreslí. Promítá se ze tří stran: rovné plochy čtou jen jednu, oblé je plynule prolnou.
vec4 precti_kresbu(out float velke) {
	vec3 p = na_veci;
	vec3 dx = dFdx(p);
	vec3 dy = dFdy(p);
	vec3 v = pow(abs(normalize(kolmo_na_veci)), vec3(6.0));
	v = max(v / (v.x + v.y + v.z) - 0.04, 0.0);
	v /= v.x + v.y + v.z;
	vec4 k = vec4(0.0);
	velke = 0.0;
	if (v.x > 0.0) kresba_z(p.zy, dx.zy, dy.zy, v.x, k, velke);
	if (v.y > 0.0) kresba_z(p.xz + 3.1, dx.xz, dy.xz, v.y, k, velke);
	if (v.z > 0.0) kresba_z(p.xy + 7.7, dx.xy, dy.xy, v.z, k, velke);
	return k;
}

void opotrebuj(vec4 kde, inout vec3 zaklad, inout float m, inout float r) {
	float velke;
	vec4 k = precti_kresbu(velke);
	float skvrna = mix(k.r, velke, 0.55); // kolem poloviny, z dálky se srovná

	float s = smoothstep(0.12, 0.95, kde.r * (0.55 + 0.9 * skvrna)) * spina * opotrebeni.x;
	zaklad *= mix(vec3(1.0), barva_spiny, s);
	r = mix(r, max(r, 0.82), s * 0.8);

	// Sešlapaný lak zmatní, zesvětlí na holé dřevo a drží rýhy od koleček. Ohmataná hrana stolu nebo klávesa se naopak vyhladí.
	float slapano = kde.a * abs(seslapani) * (0.45 + 0.75 * skvrna) * opotrebeni.x;
	if (seslapani > 0.0) zaklad = mix(zaklad, pod_povrchem, min(slapano * (0.26 + 0.7 * k.a), 0.8));
	r = mix(r, seslapani > 0.0 ? 0.8 : 0.24, min(slapano * 0.75, 1.0));

	// Odřená hrana má zubatý okraj: práh podle skvrn a zrna, ne plynulý přechod. Tmavá věc se odře do tmavšího než světlá.
	float o = smoothstep(0.42, 0.58, kde.g * 0.66 + (skvrna - 0.5) * 0.75 + (k.g - 0.5) * 0.25) * step(0.02, kde.g) * odreni * opotrebeni.x;
	zaklad = mix(zaklad, mix(zaklad * 1.9 + 0.01, pod_povrchem, 0.45), o);
	r = mix(r, drsnost_pod, o);

	// Prach leží měkce, bez ostrých okrajů. Bere na sebe odstín toho, na čem leží, a na tmavé věci u okna nesmí svítit.
	float q = kde.b * (0.62 + 0.45 * skvrna + 0.18 * (k.g - 0.5)) * prach * opotrebeni.x;
	float jas = dot(zaklad, vec3(0.3, 0.5, 0.2));
	vec3 zaprasene = mix(BARVA_PRACHU, zaklad * 0.24 / max(jas, 0.004), 0.5);
	zaklad = mix(zaklad, zaprasene, min(q * 0.36 * mix(0.4, 1.0, smoothstep(0.0, 0.25, jas)), 0.6));
	r = mix(r, max(r, 0.88), min(q * 1.1, 1.0));
	m *= 1.0 - min(q * 0.7, 1.0);

	if (opotrebeni.y > 0.0) {
		// Skvrny lesku, otisky jen místy a tam, kde se sahá, škrábance mimo prach.
		float hladke = 1.0 - smoothstep(0.55, 0.95, r);
		float rr = r + (skvrna - 0.5) * skvrny_lesku * (0.35 + r);
		rr += k.b * otisky * (0.25 + 0.75 * max(smoothstep(0.45, 0.75, velke), kde.a)) * hladke * 0.55;
		rr += k.a * skrabance * hladke * 0.4;
		r = mix(r, clamp(rr, 0.06, 1.0), opotrebeni.y);
	}
}
