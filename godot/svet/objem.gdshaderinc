// Objem světla. Slouží hlavně pohyblivým věcem: místo z atlasu se čte z mřížky bodů v bytě podle toho, kde plocha je a kam se dívá.
// Jak je textura poskládaná a proč má bod devět činitelů, popisuje smer/blender/objem.py.
uniform sampler3D objem : hint_default_black, filter_linear, repeat_disable;
uniform vec3 objem_pocatek;
uniform vec3 objem_pocet = vec3(1.0);
uniform float objem_krok = 0.2;
uniform vec3 objem_zed; // místo.x * x + místo.z * y + z = vzdálenost od zdi do chodby, v bytě kladná
uniform float objem_roh; // zeď do chodby začíná až na tomhle x, nalevo od něj je byt i za její rovinou
uniform vec3 objem_paprsky; // odkud svítí paprsky z okna
uniform vec3 objem_barva_paprsku;
uniform vec3 objem_lampa_chodby;
uniform float tloustka = 0.0; // dveře jsou tenčí než krok mřížky, stranu zdi jim určí směr, kterým se plocha dívá

// Vrstva chodba svítí z větší části přímo od lampy. Zbytek je odražený od stěn a postava ho nezastíní.
const float PRIMO_Z_CHODBY = 0.75;

vec3 v_mrizce(vec3 p) {
	return clamp((p - objem_pocatek) / objem_krok, vec3(0.0), objem_pocet - 1.0);
}

vec4 cinitel(vec3 g, int i, int vrstva, float strana) {
	vec3 bod = (g + 0.5 + objem_pocet * vec3(float(i), strana, float(vrstva))) / (objem_pocet * vec3(9.0, 2.0, 3.0));
	return textureLod(objem, bod.xzy, 0.0);
}

// Přímé světlo paprsků z okna na ploše s normálou n. Je zvlášť v průhlednosti prvního činitele, do devíti čísel by se tak ostré světlo nevešlo.
vec3 paprsky_z_okna(vec3 g, vec3 n, vec3 k_oknu, float strana) {
	return cinitel(g, 0, 0, strana).a * max(dot(n, k_oknu), 0.0) * objem_barva_paprsku;
}

vec3 ze_strany_zdi(vec3 g, vec3 n, vec3 k_oknu, float strana, float sila_chodby, vec3 stin) {
	vec3 tvary[3] = {n, n * n.yzx, n * n};
	vec3 vrstvy[3] = {svetlo_okno, svetlo_lampy, svetlo_chodba * sila_chodby * mix(1.0, stin.z, PRIMO_Z_CHODBY)};
	vec3 soucet = paprsky_z_okna(g, n, k_oknu, strana) * stin.y * svetlo_okno;
	for (int v = 0; v < 3; v++) {
		vec3 s = vec3(0.0);
		for (int i = 0; i < 9; i++) s += cinitel(g, i, v, strana).rgb * tvary[i / 3][i % 3];
		soucet += max(s, vec3(0.0)) * vrstvy[v];
	}
	return soucet;
}

vec3 svetlo_z_objemu(vec3 p, vec3 n, vec3 k_oknu, vec3 stin) {
	vec3 g = v_mrizce(p);
	float za_zdi = smoothstep(0.0, 0.15, -dot(vec3(p.xz, 1.0), objem_zed) - tloustka * dot(n.xz, objem_zed.xy)) * step(objem_roh, p.x);
	vec3 s = vec3(0.0);
	if (za_zdi < 1.0) s += ze_strany_zdi(g, n, k_oknu, 0.0, dvere, stin) * (1.0 - za_zdi);
	if (za_zdi > 0.0) s += ze_strany_zdi(g, n, k_oknu, 1.0, 1.0, stin) * za_zdi;
	return s * stin.x;
}
