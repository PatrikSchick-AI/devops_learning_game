// Společné tělo povrchů v bytě.
// Rozptýlené světlo je spočítané předem (tři vrstvy: okno, lampy, chodba) a sčítá se s vahami, takže jde zhasínat a střídat den s nocí.
// Skutečná světla ve scéně přidávají jen odlesky, jinak by se svítilo dvakrát.
global uniform vec3 svetlo_okno;
global uniform vec3 svetlo_lampy;
global uniform vec3 svetlo_chodba;
global uniform float dvere; // 0 zavřené, 1 otevřené: kolik světla z chodby pustí dovnitř
#include "res://svet/zastin.gdshaderinc"
#include "res://svet/objem.gdshaderinc"

uniform sampler2D t_barva : source_color, hint_default_white, filter_linear_mipmap_anisotropic;
uniform sampler2D t_normala : hint_normal, filter_linear_mipmap_anisotropic;
uniform sampler2D t_arm : hint_default_white, filter_linear_mipmap_anisotropic;
uniform sampler2D t_alfa : hint_default_white, filter_linear_mipmap;
uniform sampler2D t_svit : source_color, hint_default_white, filter_linear_mipmap;
uniform vec3 barva = vec3(0.8);
uniform float vrcholy = 0.0;
uniform float sila_normaly = 0.0;
uniform float drsnost = 0.5;
uniform vec3 drsnost_kanal = vec3(0.0);
uniform float kov = 0.0;
uniform vec3 kov_kanal = vec3(0.0);
uniform float chmyri = 0.0;
uniform float lak = 0.0;
uniform float kuze = 0.0;
uniform vec3 svit = vec3(0.0);
uniform float s_lampami = 0.0; // 1 = svítí jen se zapnutými lampami

#ifdef OBJEM
uniform float vlasy = 0.0; // 1 = pramen svítí podle hlavy, ne podle toho, jak je zrovna natočený
uniform float vlastni_stin = 0.0; // 1 = průhlednost barvy vrcholů je zastínění tělem samotným (podpaží, kapuce)
#else
uniform sampler2D lm_okno : hint_default_black, filter_linear;
uniform sampler2D lm_lampy : hint_default_black, filter_linear;
uniform sampler2D lm_chodba : hint_default_black, filter_linear;
uniform float na_chodbe = 0.0; // 1 = plocha za dveřmi, zavření dveří jí světlo nebere (kromě kousku stěny, který přesahuje do bytu)
#endif

#ifdef OPOTREBENI
#include "res://svet/opotrebeni.gdshaderinc"
#endif

// Odrazová kamera se dívá zpod podlahy, takže nesmí vidět nic, co je pod ní.
const uint VRSTVA_ZRCADLA = 524288u;
varying vec3 misto;

void vertex() {
	misto = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
#ifdef OPOTREBENI
	na_veci = VERTEX;
	kolmo_na_veci = NORMAL;
#endif
}

void fragment() {
	if ((CAMERA_VISIBLE_LAYERS & VRSTVA_ZRCADLA) != 0u && misto.y < 0.004) discard;
#ifdef VYREZ
	if (texture(t_alfa, UV).a < 0.45) discard;
#endif
	vec3 zaklad = texture(t_barva, UV).rgb * barva * mix(vec3(1.0), COLOR.rgb, vrcholy);
	vec3 arm = texture(t_arm, UV).rgb;
	float r = drsnost * (dot(drsnost_kanal, vec3(1.0)) > 0.5 ? dot(arm, drsnost_kanal) : 1.0);
	float m = kov * (dot(kov_kanal, vec3(1.0)) > 0.5 ? dot(arm, kov_kanal) : 1.0);
	NORMAL_MAP = texture(t_normala, UV).rgb;
	NORMAL_MAP_DEPTH = sila_normaly;
	r = clamp(mix(r, 0.12, lak * 0.8), 0.06, 1.0);
#ifdef OPOTREBENI
	// Rozmazaný odraz v parketách opotřebení neukáže, tam by jen stálo čas.
	if (opotrebeni.x + opotrebeni.y > 0.0 && (CAMERA_VISIBLE_LAYERS & VRSTVA_ZRCADLA) == 0u) opotrebuj(texture(maska, UV2), zaklad, m, r);
#endif
	ALBEDO = zaklad;
	METALLIC = m;
	ROUGHNESS = r;
	vec3 kolmice = NORMAL;
#ifdef OBJEM
	// Z atlasu by vystoupila i kresba látky, tady ji do světla musí dostat normála. Rub pramene vlasů svítí jako jeho líc, jinak by vlasy zrnily.
	if (vlasy > 0.5) kolmice = FRONT_FACING ? NORMAL : -NORMAL;
	else if (sila_normaly > 0.0) {
		vec2 t = NORMAL_MAP.xy * 2.0 - 1.0;
		kolmice = normalize(mix(NORMAL, TANGENT * t.x + BINORMAL * t.y + NORMAL * sqrt(max(0.0, 1.0 - dot(t, t))), sila_normaly));
	}
#endif
	kolmice = (INV_VIEW_MATRIX * vec4(kolmice, 0.0)).xyz;
	vec3 k_oknu = normalize(objem_paprsky - misto);
	vec3 k_lampe = normalize(objem_lampa_chodby - misto);
#ifdef OBJEM
	vec3 stin = zastin(misto, kolmice, 1.0, k_oknu, k_lampe);
	vec3 sv = svetlo_z_objemu(misto, kolmice, k_oknu, stin) * mix(1.0, COLOR.a, vlastni_stin);
#else
	vec3 stin = zastin(misto, kolmice, 0.0, k_oknu, k_lampe);
	vec3 okno = texture(lm_okno, UV2).rgb;
	// V atlasu jsou paprsky smíchané se světlem oblohy. Kolik jich tu je, ví objem, a jen o ně smí postava plochu připravit.
	if (stin.y < 0.99) okno = max(okno - paprsky_z_okna(v_mrizce(misto), kolmice, k_oknu, 0.0) * (1.0 - stin.y), okno * 0.4);
	vec3 chodba = texture(lm_chodba, UV2).rgb * mix(dvere, 1.0, na_chodbe * step(objem_roh, misto.x)) * mix(1.0, stin.z, PRIMO_Z_CHODBY);
	vec3 sv = (okno * svetlo_okno + texture(lm_lampy, UV2).rgb * svetlo_lampy + chodba * svetlo_chodba) * stin.x;
#endif
	float okraj = 1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0);
	EMISSION = zaklad * (1.0 - m) * sv + svit * texture(t_svit, UV).rgb * mix(vec3(1.0), svetlo_lampy, s_lampami);
	// Chlupatá látka má na okrajích světlejší lem, kůže teplejší přechod.
	EMISSION += chmyri * 0.55 * pow(okraj, 3.0) * sv * mix(vec3(1.0), zaklad, 0.6);
	EMISSION += kuze * vec3(0.30, 0.07, 0.03) * pow(okraj, 2.0) * sv * zaklad;
	// Ve tmavých koutech nesmí svítit odraz celé místnosti.
	AO = clamp(dot(sv, vec3(0.3, 0.5, 0.2)) * 3.0 + 0.04, 0.0, 1.0);
	AO_LIGHT_AFFECT = 0.0;
#ifdef ZRCADLO
	SPECULAR = 0.0;
	EMISSION += odraz_podlahy(zaklad, ROUGHNESS, okraj, FRAGCOORD, SCREEN_UV, VIEWPORT_SIZE, NORMAL, VIEW_MATRIX);
#endif
}

void light() {
	vec3 h = normalize(VIEW + LIGHT);
	float nl = clamp(dot(NORMAL, LIGHT), 0.0, 1.0);
	float nv = max(dot(NORMAL, VIEW), 0.02);
	float nh = clamp(dot(NORMAL, h), 0.0, 1.0);
	float vh = clamp(dot(VIEW, h), 0.0, 1.0);
	float a = max(ROUGHNESS * ROUGHNESS, 0.01);
	float a2 = a * a;
	float d = nh * nh * (a2 - 1.0) + 1.0;
	float k = a * 0.5;
	float g = 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
	vec3 f0 = mix(vec3(0.04), ALBEDO, METALLIC);
	vec3 f = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
	SPECULAR_LIGHT += LIGHT_COLOR * ATTENUATION * SPECULAR_AMOUNT * min(a2 / (PI * d * d) * g, 40.0) * f * nl / PI;
}
