shader_type spatial;
render_mode unshaded, shadows_disabled, depth_draw_never, cull_disabled;
// Mokré sklo přes celý okenní otvor. Vše se počítá v metrech na rovině skla, takže kapky
// drží velikost při přiblížení. Obraz města se bere ze snímku obrazovky a láme se v kapkách.

global uniform float noc;
global uniform float dest;

uniform sampler2D obraz : hint_screen_texture, repeat_disable, filter_linear_mipmap;
uniform sampler2D hloubka : hint_depth_texture, repeat_disable, filter_nearest;
uniform sampler2D sum : repeat_enable, filter_linear_mipmap;
uniform vec4 otvor = vec4(2.26, 1.0, 4.98, 2.86);	// levý dolní a pravý horní roh skla (x, y)
uniform vec2 tabulky = vec2(5.0, 4.0);
// Stejné zkosení krajiny jako v mesto.gd; určuje, kde kapky vidí obzor.
uniform float sklon = 0.162;
uniform float zamlzeni : hint_range(0.0, 1.0) = 1.0;
uniform float odraz_bytu : hint_range(0.0, 4.0) = 1.0;
uniform vec3 barva_bytu : source_color = vec3(1.0, 0.72, 0.42);
// Svítidla v bytě (x, y, z, poloměr záře). V odrazu leží zrcadlově za sklem.
uniform vec4 lampa_1 = vec4(4.62, 1.42, -4.35, 0.065);
uniform vec4 lampa_2 = vec4(1.62, 1.55, -4.78, 0.20);
uniform vec4 lampa_3 = vec4(5.95, 1.45, -2.60, 0.16);

varying vec3 svet;

void vertex() {
	svet = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

float nahoda(vec2 p) {
	uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
	uint n = (q.x ^ q.y) * 1597334673u;
	n ^= n >> 15u;
	n *= 2246822519u;
	n ^= n >> 13u;
	return float(n) * (1.0 / 4294967295.0);
}

vec3 nahoda3(vec2 p) {
	float a = nahoda(p);
	return vec3(a, nahoda(p + vec2(57.0, 113.0)), nahoda(p + vec2(271.0, 31.0)));
}

// Poloha na skle -> souřadnice v obrazovce. Bod se drží v otvoru, aby kapky nelámaly zeď a lampy.
vec2 na_obrazovku(vec2 bod, mat4 do_zaberu, float z) {
	bod = clamp(bod, otvor.xy + 0.03, otvor.zw - 0.03);
	vec4 c = do_zaberu * vec4(bod, z, 1.0);
	return c.xy / c.w * 0.5 + 0.5;
}

// Vrstva sedících kapek. Vrací směr od středu kapky (xy, v poloměrech), krytí a náhodné číslo.
vec4 kapky(vec2 p, float bunka, float r_od, float r_do, float stih, float hustota, float pixel, float sul) {
	// Mřížka každé vrstvy je pootočená, jinak se kapky rovnají do viditelných řádků.
	float uhel = 0.45 + sul * 0.037;
	mat2 otoc = mat2(vec2(cos(uhel), sin(uhel)), vec2(-sin(uhel), cos(uhel)));
	vec2 g = otoc * p / bunka;
	g.x += nahoda(vec2(floor(g.y), sul)) * 7.0;
	vec2 id = floor(g);
	vec3 h = nahoda3(id + sul);
	float r = mix(r_od, r_do, h.z * h.z);
	vec2 volno = vec2(0.5) - vec2(r * mix(1.0 / stih, 1.25, h.z) / bunka);
	vec2 stred = 0.5 + (h.xy - 0.5) * 2.0 * volno;
	vec2 v = (fract(g) - stred) * bunka * otoc;	// násobení zprava otáčí zpět
	// Větší kapky jsou tíhou protažené a nepravidelné.
	v.y *= mix(stih, 0.78, h.z);
	v.x *= 1.0 + 0.35 * sin(v.y / r * 1.7 + h.x * 20.0) * h.z;
	v.y += r * 0.12 * h.z;
	float l = length(v);
	float je = step(fract(h.x * 17.31 + h.y * 5.7), hustota);
	// Kapka menší než pixel se ztlumí na svou skutečnou plochu.
	float kryti = clamp((r - l) / pixel + 0.5, 0.0, 1.0) * min(1.0, r * 2.4 / pixel);
	return vec4(v / r, kryti * je, fract(h.z * 91.7 + h.x));
}

// Stékající kapky. Hlava sjíždí trhaně sloupcem, za ní zůstává čistá stopa a drobné kapičky.
// Vrací směr, krytí kapky a krytí stopy; `napric` je poloha napříč stopou od -1 do 1.
vec4 stekani(vec2 p, float sirka, float cyklus, float r, float hustota, float pixel, float sul, out float napric) {
	float sl = floor(p.x / sirka);
	float h = nahoda(vec2(sl, sul));
	float h2 = nahoda(vec2(sl, sul + 7.0));
	float y = p.y / cyklus + h * 9.0;
	float t = TIME * mix(0.035, 0.085, h2);
	// Pohyb se zadrháváním: kapka chvíli stojí, nabere vodu a rozjede se.
	t += 0.055 * sin(t * 19.0 + h * 40.0);
	float yy = y + t;
	float id = floor(yy);
	float je = step(nahoda(vec2(sl + 3.0, id + sul)), hustota);
	float fy = fract(yy) * cyklus;	// metry nad spodkem buňky; hlava sedí nízko
	float hlava = cyklus * 0.12;
	// Svislá dráha se stáčí podle nerovností skla.
	float vlna = (texture(sum, vec2(sl * 0.137 + sul * 0.31, p.y * 0.55)).r - 0.5) * sirka * 1.5;
	float x = (fract(p.x / sirka) - 0.5) * sirka - clamp(vlna, -sirka * 0.33, sirka * 0.33);
	vec2 v = vec2(x, fy - hlava);
	v.y *= v.y > 0.0 ? 0.55 : 1.0;
	float l = length(v);
	float kr = clamp((r - l) / pixel + 0.5, 0.0, 1.0) * min(1.0, r * 2.4 / pixel);
	float nad = fy - hlava;
	float delka = cyklus * mix(0.45, 0.86, h);
	float sir = r * mix(0.95, 0.40, clamp(nad / delka, 0.0, 1.0));
	napric = clamp(x / sir, -1.0, 1.0);
	float stopa = clamp((sir - abs(x)) / max(pixel, r * 0.3) + 0.5, 0.0, 1.0) * step(0.0, nad) * smoothstep(delka, delka * 0.55, nad);
	// Zbytky vody ve stopě.
	float kus = r * 1.9;
	float ky = floor(p.y / kus);
	float hk = nahoda(vec2(sl + 11.0, ky + sul));
	vec2 w = vec2(x - (hk - 0.5) * r * 0.8, (fract(p.y / kus) - 0.5) * kus);
	float rk = r * mix(0.26, 0.58, hk);
	float zb = clamp((rk - length(w)) / pixel + 0.5, 0.0, 1.0) * min(1.0, rk * 2.4 / pixel) * step(0.35, hk) * step(r, nad) * smoothstep(delka, delka * 0.6, nad);
	if (zb > kr) {
		return vec4(w / rk, zb * je, stopa * je);
	}
	return vec4(v / r, kr * je, stopa * je);
}

void fragment() {
	vec2 p = svet.xy;
	float z = svet.z;
	mat4 do_zaberu = PROJECTION_MATRIX * VIEW_MATRIX;
	float pixel = max(length(vec2(dFdx(p.x), dFdy(p.x))), 1e-5);

	vec2 rozmer = (otvor.zw - otvor.xy) / tabulky;
	vec2 q = (p - otvor.xy) / rozmer;
	vec2 id = floor(q);
	vec2 f = (q - id) * rozmer;
	vec3 ht = nahoda3(id + 3.0);
	vec2 k_okraji = min(f, rozmer - f);
	float dole = f.y;
	float s1 = texture(sum, p * 0.9 + ht.xy).r;
	float s2 = texture(sum, p * 4.3 + ht.yz).r;

	// --- voda na skle
	float mokro = smoothstep(0.0, 0.25, dest);
	vec4 a = kapky(p, 0.0185, 0.0018, 0.0046, 0.50, 0.78 * dest * smoothstep(0.30, 0.62, s2 + 0.08), pixel, 11.0);
	vec4 b = kapky(p + 0.37, 0.029, 0.0030, 0.0074, 0.58, 0.72 * dest * smoothstep(0.22, 0.50, s1 + 0.06), pixel, 47.0);
	vec4 c = kapky(p + 0.71, 0.061, 0.0066, 0.0118, 0.90, 0.30 * dest * smoothstep(0.32, 0.6, s1), pixel, 83.0);
	float n1;
	float n2;
	vec4 d1 = stekani(p, 0.040, 1.05, 0.0060, 0.46 * dest, pixel, 5.0, n1);
	vec4 d2 = stekani(p + vec2(0.023, 0.31), 0.121, 1.7, 0.0098, 0.52 * dest, pixel, 29.0, n2);

	float stopa = max(d1.w, d2.w);
	float napric = d1.w > d2.w ? n1 : n2;
	vec2 smer = vec2(0.0);
	float kryti = 0.0;
	float tlou = 0.0;
	float kapka_cislo = 0.0;
	float bez_stopy = 1.0 - stopa;
	if (a.z * bez_stopy > kryti) { smer = a.xy; kryti = a.z * bez_stopy; tlou = 0.75; kapka_cislo = a.w; }
	if (b.z * bez_stopy > kryti) { smer = b.xy; kryti = b.z * bez_stopy; tlou = 0.9; kapka_cislo = b.w; }
	if (c.z * bez_stopy > kryti) { smer = c.xy; kryti = c.z * bez_stopy; tlou = 1.0; kapka_cislo = c.w; }
	if (d1.z > kryti) { smer = d1.xy; kryti = d1.z; tlou = 1.0; }
	if (d2.z > kryti) { smer = d2.xy; kryti = d2.z; tlou = 1.0; }

	// Souvislý vodní film: svislé pramínky, které obraz jemně rozvlní do stran.
	float t = TIME * 0.05;
	vec2 fp = vec2(p.x * 2.3, p.y * 0.21 + t);
	float f0 = texture(sum, fp, 1.0).r;
	float fx = texture(sum, fp + vec2(0.012, 0.0), 1.0).r - f0;
	float fy = texture(sum, vec2(p.x * 0.7, p.y * 0.5 + t * 0.6) + 0.5, 1.5).r - 0.5;
	vec2 film = vec2(fx * 0.042, fy * 0.012) * mokro * (0.35 + 0.65 * dest);

	// --- zamlžení: od rámu a hlavně od spodní hrany každé tabulky
	float mlz = 0.95 * exp(-dole / (0.045 + 0.05 * s1)) + 0.55 * exp(-k_okraji.x / 0.030) + 0.35 * exp(-(rozmer.y - f.y) / 0.022);
	mlz += (0.04 + 0.20 * smoothstep(0.52, 0.78, s1)) * dest;
	// Bez deště zůstane jen tenký srážený proužek u rámů.
	mlz = clamp(mlz * mix(0.7, 1.25, s2) * mix(0.45, 1.0, dest) * zamlzeni, 0.0, 1.0);
	mlz *= 1.0 - stopa;

	// --- obraz města za sklem
	vec2 zde = na_obrazovku(p, do_zaberu, z);
	vec2 oprava = SCREEN_UV - zde;	// srovná případné chvění projekce při TAA
	// Stopa po kapce je tenký vodní sloupec: láme do stran jako válcová čočka.
	vec2 uv = na_obrazovku(p + film - vec2(napric * 0.045, 0.0) * stopa, do_zaberu, z) + oprava;
	// Lom nesmí sáhnout na předmět před sklem.
	float hz = textureLod(hloubka, uv, 0.0).r;
	if (hz > FRAGCOORD.z + 0.00002) {
		uv = SCREEN_UV;
	}
	float lod = mix(0.12 * dest, 4.2, pow(mlz, 1.6));
	vec3 mesto = textureLod(obraz, uv, lod).rgb;
	// Rozptyl v mokrém skle: jasná světla se rozpijí do okolí, víc svisle po směru stékání.
	vec2 krok = vec2(0.0, 0.012);
	vec3 rozptyl = textureLod(obraz, uv + krok, 3.6).rgb + textureLod(obraz, uv - krok, 3.6).rgb;
	rozptyl += textureLod(obraz, uv + krok * 2.4, 4.6).rgb + textureLod(obraz, uv - krok * 2.4, 4.6).rgb;
	rozptyl *= 0.25;
	mesto = mix(mesto, rozptyl, 0.05 + 0.06 * dest);

	// Pára na skle: rozmazaný obraz s mléčným nádechem.
	vec3 para = rozptyl * 0.85 + vec3(0.018, 0.028, 0.050) * mix(4.0, 1.0, smoothstep(0.0, 0.7, noc));
	mesto = mix(mesto, para, mlz * 0.74);
	// Levá hrana stopy chytá světlo oblohy, pravá je ve stínu.
	mesto += rozptyl * stopa * (0.30 * smoothstep(0.35, 0.95, -napric) - 0.38 * smoothstep(0.35, 0.95, napric));

	// --- kapka jako čočka: ukazuje převrácený široký výřez, dole nebe a nahoře tmavé střechy
	float l2 = min(dot(smer, smer), 1.0);
	// Zakřivení kapky vidí celý výhled najednou, proto se míří podle obzoru, ne podle místa kapky.
	float obzor = CAMERA_POSITION_WORLD.y - (CAMERA_POSITION_WORLD.z - z) * sklon;
	vec2 cil = vec2(p.x - smer.x * (0.12 + 0.30 * l2), mix(p.y, obzor + 0.10, 0.8 * tlou) - smer.y * (0.35 + 0.40 * l2));
	vec2 uvk = na_obrazovku(cil, do_zaberu, z) + oprava;
	if (textureLod(hloubka, uvk, 0.0).r > FRAGCOORD.z + 0.00002) {
		uvk = uv;
	}
	vec3 cocka = textureLod(obraz, uvk, 3.0).rgb;
	float okraj = smoothstep(0.45, 1.0, l2);
	cocka *= mix(1.45, 0.34, okraj * smoothstep(-0.7, 0.8, smer.y));
	// Lesk na horní hraně od oblohy a teplá jiskra od lampy v pokoji.
	float jiskra = exp(-dot(smer - vec2(0.30, -0.42), smer - vec2(0.30, -0.42)) * 16.0);
	cocka += rozptyl * jiskra * 0.9;
	// Část kapek zachytí přímo světlou oblohu a zableskne se skoro bíle.
	float zablesk = step(0.70, fract(kapka_cislo * 7.7)) * (1.0 - l2 * 0.6);
	cocka = cocka * (0.85 + 1.1 * zablesk) + vec3(0.75, 0.88, 1.0) * dot(cocka, vec3(0.2, 0.5, 0.3)) * 1.1 * zablesk;
	float tepla = exp(-dot(smer - vec2(-0.32, 0.40), smer - vec2(-0.32, 0.40)) * 22.0);
	cocka += barva_bytu * tepla * 0.035 * odraz_bytu * smoothstep(0.0, 0.6, noc);
	vec3 vysl = mix(mesto, cocka, kryti);

	// --- slabý odraz teplé místnosti
	vec3 oko = CAMERA_POSITION_WORLD;
	vec3 v = normalize(svet - oko);
	float fres = 0.04 + 0.96 * pow(1.0 - abs(v.z), 5.0);
	vec2 naklon = (ht.xy - 0.5) * 0.03 + film * 0.6;	// tabulky nesedí přesně v jedné rovině
	vec3 odraz = barva_bytu * 0.05 * smoothstep(otvor.w, otvor.y, p.y) * (0.6 + 0.8 * s1);
	vec4 lampy[3] = { lampa_1, lampa_2, lampa_3 };
	for (int i = 0; i < 3; i++) {
		vec3 zr = vec3(lampy[i].xy, 2.0 * z - lampy[i].z);
		vec3 w = zr - oko;
		vec2 m = oko.xy + v.xy / v.z * w.z - zr.xy + naklon * (-w.z);
		float r = lampy[i].w;
		odraz += barva_bytu * (2.2 * exp(-dot(m, m) / (r * r)) + 0.06 * exp(-length(m) / (r * 1.8)));
	}
	vysl += odraz * fres * 1.3 * odraz_bytu * mix(0.25, 1.0, smoothstep(0.0, 0.7, noc)) * (1.0 - 0.5 * kryti);
	ALBEDO = vysl;
}
