// Obrazovka počítače. Souřadnice níže jsou v pixelech předlohy 1920×1080
// (.dilna/gen/monitor.png); při jiném rozložení obrázku je potřeba je upravit.
shader_type spatial;
render_mode cull_back, shadows_disabled;

uniform sampler2D obraz : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform float svit : hint_range(0.0, 8.0) = 1.15;
uniform float radkovani : hint_range(0.0, 0.2) = 0.035;
uniform float zivost : hint_range(0.0, 1.0) = 1.0; // 0 = nehybný obrázek
uniform float lesk : hint_range(0.0, 1.0) = 0.12; // drsnost skla

global uniform vec2 opotrebeni;
uniform sampler2D kresba : hint_default_black, filter_linear_mipmap_anisotropic, repeat_enable;
uniform float spina = 0.0;
uniform float otisky = 0.0;

const vec2 ROZMER = vec2(1920.0, 1080.0);
const float VLEVO = 1284.0;      // levý okraj terminálu
const float VPRAVO = 1918.0;
const float NAHORE = 60.5;       // horní hrana prvního řádku
const float RADEK = 27.0;
const float MIST = 20.0;         // kolik řádků se do okna vejde
const float KONEC_VYZVY = 1571.0;
const vec3 POZADI_TERMINALU = vec3(7.0, 11.0, 19.0) / 255.0;

float nahoda(float n) {
	return fract(sin(n * 91.17) * 43758.5453);
}

vec3 do_linearu(vec3 c) {
	return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, step(c, vec3(0.04045)));
}

// Šířka řádků předlohy, na příkazových řádcích po konec příkazu.
float konec_radku(int r) {
	if (r == 0) return 1712.0;
	if (r == 3) return 1785.0;
	if (r == 7) return 1880.0;
	return 1648.0; // df -h /
}

bool je_prikaz(int r) {
	return r == 0 || r == 3 || r == 7 || r == 9;
}

// Plynulá náhodná řada pro graf.
float rada(float x, float s) {
	float i = floor(x);
	float f = fract(x);
	float a = nahoda(i + s);
	float b = nahoda(i + 1.0 + s);
	return mix(a, b, f);
}

// Hodnota křivky grafu 0..1: pomalá vlna s drobnými zuby po šesti bodech.
float krivka(float x, float s) {
	return clamp(rada(x / 9.0, s) * 0.72 + rada(x / 2.0, s + 57.0) * 0.20 + rada(x, s + 131.0) * 0.12, 0.0, 1.0);
}

void fragment() {
	vec2 dx = dFdx(UV);
	vec2 dy = dFdy(UV);
	vec2 p = UV * ROZMER;
	vec3 barva = textureGrad(obraz, UV, dx, dy).rgb;
	float t = TIME;

	if (zivost > 0.5 && p.x > VLEVO && p.y > NAHORE && p.y < NAHORE + RADEK * MIST) {
		// Terminál opakuje dvanáct řádků předlohy: příkaz se vypíše, naskočí výstup, chvíli klid.
		// Čtyři příkazy za periodu. Rozpis drží dvanáctiřádkový vzor předlohy:
		// po odeslání přibude řádek, pak výstup a další výzva.
		float perioda = 36.0;
		float c = mod(t, perioda);
		float hotovo = 12.0 + floor(t / perioda) * 12.0;
		if (c >= 6.6) hotovo += 1.0;
		if (c >= 7.3) hotovo += 2.0;
		if (c >= 15.4) hotovo += 1.0;
		if (c >= 16.2) hotovo += 1.0;
		if (c >= 16.9) hotovo += 2.0;
		if (c >= 25.2) hotovo += 1.0;
		if (c >= 25.6) hotovo += 1.0;
		if (c >= 31.4) hotovo += 1.0;
		if (c >= 32.0) hotovo += 2.0;
		// Příkaz se píše od začátku psaní do odeslání a celý chvíli počká.
		float psani = 0.0;
		bool pise = false;
		if (c >= 5.0 && c < 6.6) { pise = true; psani = (c - 5.0) / 1.2; }
		if (c >= 13.0 && c < 15.4) { pise = true; psani = (c - 13.0) / 2.0; }
		if (c >= 23.0 && c < 25.2) { pise = true; psani = (c - 23.0) / 1.8; }
		if (c >= 30.0 && c < 31.4) { pise = true; psani = (c - 30.0) / 1.0; }
		psani = min(psani, 1.0);

		float posun = max(0.0, hotovo + 1.0 - MIST);
		float okno = floor((p.y - NAHORE) / RADEK);
		float radek = okno + posun;
		float v_radku = p.y - NAHORE - okno * RADEK;

		vec3 text = do_linearu(POZADI_TERMINALU);
		if (radek <= hotovo) {
			int r = int(mod(radek, 12.0));
			bool aktualni = radek == hotovo;
			float sirka = VPRAVO;
			if (aktualni) {
				// Rozepsaný řádek: výzva a z příkazu jen už napsaná část.
				sirka = KONEC_VYZVY;
				if (pise && je_prikaz(r))
					sirka = KONEC_VYZVY + floor(psani * (konec_radku(r) - KONEC_VYZVY) / 11.0) * 11.0;
				if (!je_prikaz(r)) r = 0;
			}
			if (p.x < sirka) {
				vec2 zdroj = vec2(p.x, NAHORE + float(r) * RADEK + v_radku) / ROZMER;
				text = textureGrad(obraz, zdroj, dx, dy).rgb;
			}
			// Kurzor: při psaní svítí, v klidu bliká.
			bool sviti = pise || fract(t * 0.95) < 0.55;
			float kx = max(sirka, KONEC_VYZVY) + 2.0;
			if (aktualni && sviti && p.x >= kx && p.x < kx + 11.0 && v_radku > 3.0 && v_radku < 25.0)
				text = do_linearu(vec3(0.49, 0.94, 0.75));
		}
		barva = text;
	}

	// Graf odezvy se přepočítává celý, posouvá se zprava doleva.
	if (zivost > 0.5 && p.x > 1306.0 && p.x < 1896.0 && p.y > 780.0 && p.y < 1020.0) {
		vec3 karta = do_linearu(vec3(19.0, 29.0, 47.0) / 255.0);
		vec3 g = karta;
		float mrizka = mod(p.y - 824.0, 46.0);
		if (mrizka < 2.0 && p.y < 990.0 && p.x > 1314.0 && p.x < 1888.0)
			g = do_linearu(vec3(31.0, 44.0, 66.0) / 255.0);
		if (p.x >= 1314.0 && p.x <= 1888.0 && p.y <= 1013.0) {
			float x = (p.x - 1314.0) / 7.0 + t * 1.4;
			float ya = 1010.0 - krivka(x, 3.0) * 195.0;
			float yb = 1011.0 - krivka(x, 211.0) * 140.0;
			float sa = 1010.0 - krivka(x + 0.15, 3.0) * 195.0;
			float sb = 1011.0 - krivka(x + 0.15, 211.0) * 140.0;
			vec3 modra = do_linearu(vec3(0.35, 0.78, 1.0));
			vec3 mata = do_linearu(vec3(0.49, 0.94, 0.75));
			g = mix(g, modra, 0.07 * step(ya, p.y));
			g = mix(g, mata, 0.07 * step(yb, p.y));
			// Tloušťka čáry podle sklonu, aby strmé úseky neslábly.
			float ta = 2.0 + abs(sa - ya) * 0.45;
			float tb = 2.0 + abs(sb - yb) * 0.45;
			g = mix(g, modra, 1.0 - smoothstep(ta - 0.8, ta + 0.8, abs(p.y - ya)));
			g = mix(g, mata, 1.0 - smoothstep(tb - 0.8, tb + 0.8, abs(p.y - yb)));
		}
		barva = g;
	}

	// Řádkování po šesti bodech předlohy; z dálky se samo vytratí, jinak by dělalo moaré.
	float hustota = fwidth(p.y / 6.0);
	float vidno = 1.0 - smoothstep(0.25, 0.5, hustota);
	barva *= 1.0 - radkovani * vidno * (0.5 + 0.5 * cos(p.y / 6.0 * 6.28318));

	ALBEDO = vec3(0.004);
	ROUGHNESS = lesk;
	SPECULAR = 0.3;
	EMISSION = barva * svit;
	// Zaprášené sklo s otisky. Na svítícím textu skoro není znát, ukáže se v odlesku lampy a na tmavých místech. Měřítko je v metrech jako u ostatních povrchů.
	if (opotrebeni.x + opotrebeni.y > 0.0) {
		vec4 k = texture(kresba, UV * vec2(1.28, 0.72));
		float mastne = otisky * k.b * smoothstep(0.35, 0.8, texture(kresba, UV * vec2(0.31, 0.17) + 0.4).r);
		float zaprasene = spina * (0.4 + 0.6 * k.r) * (0.35 + 0.65 * smoothstep(0.75, 1.0, max(abs(UV.x * 2.0 - 1.0), UV.y)));
		ALBEDO += vec3(0.05, 0.047, 0.042) * (0.5 * zaprasene + mastne) * opotrebeni.x;
		EMISSION *= 1.0 - 0.10 * mastne * opotrebeni.x;
		ROUGHNESS += (0.30 * mastne + 0.14 * zaprasene) * opotrebeni.y;
	}
}
