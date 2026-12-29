class_name Opotrebeni
extends RefCounted
## Co který povrch snese: jak moc se zanese, odře a ohmatá. Kde se to stane, říká maska z Blenderu (smer/blender/opotrebeni.py).
## Celé se to vypíná globálním parametrem shaderů "opotrebeni": Vector2(0, 0) = byt jako nový, x špína a odření, y nerovný lesk.

const PODKLADY := "res://podklady/"
const KRESBA := PODKLADY + "kresba.png"

const DREVO := {"spina": 0.7, "prach": 0.55, "odreni": 0.75, "pod_povrchem": Vector3(0.34, 0.22, 0.13), "drsnost_pod": 0.7, "seslapani": -0.6, "skvrny_lesku": 0.3, "otisky": 0.3, "skrabance": 0.5}
const DVERE := {"spina": 0.8, "prach": 0.2, "odreni": 0.45, "pod_povrchem": Vector3(0.17, 0.08, 0.03), "drsnost_pod": 0.6, "seslapani": -0.6, "skvrny_lesku": 0.3, "otisky": 0.4, "skrabance": 0.5}
const LATKA := {"spina": 0.35, "prach": 0.12, "skvrny_lesku": 0.12}
const SMALT := {"spina": 0.65, "prach": 0.95, "odreni": 0.55, "pod_povrchem": Vector3(0.16, 0.10, 0.07), "skvrny_lesku": 0.5, "otisky": 0.9, "skrabance": 0.35}
const LEDNICE := {"spina": 0.65, "prach": 2.6, "odreni": 0.55, "pod_povrchem": Vector3(0.16, 0.10, 0.07), "skvrny_lesku": 0.5, "otisky": 0.9, "skrabance": 0.35}
const OKNO := {"spina": 0.55, "prach": 0.15, "odreni": 0.75, "pod_povrchem": Vector3(0.24, 0.235, 0.225), "drsnost_pod": 0.38, "skvrny_lesku": 0.4, "otisky": 0.5, "skrabance": 0.5}
const PLAST := {"spina": 0.55, "prach": 0.5, "odreni": 0.4, "pod_povrchem": Vector3(0.09, 0.09, 0.09), "drsnost_pod": 0.32, "seslapani": -0.4, "skvrny_lesku": 0.35, "otisky": 0.6, "skrabance": 0.4}
const KOV := {"spina": 0.5, "prach": 0.6, "skvrny_lesku": 0.55, "otisky": 0.9, "skrabance": 0.6}
const KLAVESY := {"spina": 0.4, "prach": 0.4, "seslapani": -0.8, "skvrny_lesku": 0.4, "otisky": 0.4}
const KOV_LAKOVANY := {"spina": 0.55, "prach": 0.6, "odreni": 0.75, "pod_povrchem": Vector3(0.24, 0.235, 0.225), "drsnost_pod": 0.38, "skvrny_lesku": 0.4, "otisky": 0.5, "skrabance": 0.5}
const KERAMIKA := {"spina": 0.75, "prach": 0.35, "skvrny_lesku": 0.6, "otisky": 0.7, "skrabance": 0.2}
const PAPIR := {"spina": 0.35, "prach": 0.35, "skvrny_lesku": 0.2, "otisky": 0.2}
const LIST := {"spina": 0.2, "prach": 0.45, "skvrny_lesku": 0.35}
const ZED := {"spina": 0.7, "prach": 0.4, "seslapani": -0.35, "skvrny_lesku": 0.15}
const SKLO := {"spina": 0.8, "prach": 0.4, "skvrny_lesku": 0.35, "otisky": 0.8}
const OSTATNI := {"spina": 0.45, "prach": 0.6, "skvrny_lesku": 0.35, "otisky": 0.3, "skrabance": 0.2}

## Povrch patří do první řady, ve které některé slovo začíná jeho jméno.
const TRIDY: Array[Array] = [
	[{"spina": 0.8, "prach": 0.45, "odreni": 0.35, "pod_povrchem": Vector3(0.36, 0.23, 0.14), "drsnost_pod": 0.75, "seslapani": 0.8, "skvrny_lesku": 0.35, "skrabance": 0.7}, ["parkety"]],
	[{"spina": 0.7, "prach": 0.5, "odreni": 0.25, "pod_povrchem": Vector3(0.30, 0.20, 0.13)}, ["trám", "prkna", "wooden_crate"]],
	[ZED, ["omítka", "spodní omítka", "chodba"]],
	[SKLO, ["sklenice", "láhev", "wine_bottles_01_glass", "wine_bottles_01_wine", "alarm_clock_01_Glass", "electric_stove_glass", "svítí"]],
	[KERAMIKA, ["kachle", "hrnek", "talíř", "dlažba", "jug", "planter_pot", "potted_plant_02_pot"]],
	[LEDNICE, ["lednice"]],
	[{"spina": 0.65, "prach": 4.5, "odreni": 0.55, "pod_povrchem": Vector3(0.16, 0.10, 0.07), "skvrny_lesku": 0.5, "otisky": 0.5, "skrabance": 0.35}, ["skříň PC"]],
	[SMALT, ["radiátor", "trubky", "pot_enamel"]],
	[{"spina": 0.65, "prach": 0.6, "skvrny_lesku": 0.5, "otisky": 0.9, "skrabance": 0.35}, ["electric_stove"]],
	[{"spina": 0.7, "prach": 1.8, "odreni": 0.75, "pod_povrchem": Vector3(0.34, 0.22, 0.13), "drsnost_pod": 0.7, "seslapani": -0.6, "skvrny_lesku": 0.3, "otisky": 0.3, "skrabance": 0.5}, ["knihovna"]],
	[{"spina": 0.5, "prach": 0.5, "skvrny_lesku": 0.4, "otisky": 0.6, "skrabance": 0.4}, ["Ukulele"]],
	[{"spina": 0.3, "prach": 0.15, "skvrny_lesku": 0.4, "otisky": 0.7, "skrabance": 0.6}, ["vinyl"]],
	[KOV, ["chrom", "mosaz", "nerez", "brass_pan", "hliník"]],
	[KOV_LAKOVANY, ["ocelové nohy", "desk_lamp"]],
	[OKNO, ["ocel okna"]],
	[DVERE, ["dveře"]],
	[DREVO, ["lišta", "stůl", "stolek", "rám postele", "kuchyň", "gramofon", "miska", "nožka", "painted_wooden", "wooden_"]],
	[LATKA, ["peřina", "prostěradlo", "povlak", "gauč", "deka", "polštář", "batoh", "koberec", "třásně", "utěrka", "ponožka", "rohožka", "potah", "teniska", "podložka", "kůže"]],
	[LIST, ["list břečťanu", "šlahoun", "anthurium", "calathea", "potted_plant", "food_apple", "brambůrek", "obsah"]],
	[{"spina": 0.2, "skvrny_lesku": 0.3}, ["hlína"]],
	[PAPIR, ["desky", "papír", "potisky", "list ", "karton", "hřbet", "etiketa", "proužek"]],
	[KLAVESY, ["kláves"]],
	[PLAST, ["černý plast", "classic_laptop", "gamepad", "router", "mechanika", "prodlužka", "disk", "fleška", "magnet", "alarm_clock", "multi_cleaner", "hnědá páska"]],
]
## Povrchy, které zůstávají jako nové, a proč.
const BEZ_OPOTREBENI: Dictionary[String, String] = {
	"káva": "hladina, nic se na ní neusadí", "spára": "jen tma mezi prkny",
	"kontrolka": "svítí", "ledka": "svítí", "ledka 2": "svítí", "podsvícení": "svítí", "stínítko": "svítí", "světlo linky": "svítí", "světýlka": "svítí", "desk_lamp_arm_01_light": "svítí",
}


## Nastaví povrchu kresbu, třídu a masku jeho atlasu (sklo a obrazovka žádnou nemají). Bez podkladů z opotrebeni.py zůstane jako nový.
static func nastav(m: ShaderMaterial, nazev: String, atlas := "") -> void:
	if nazev in BEZ_OPOTREBENI or not ResourceLoader.exists(KRESBA): return
	if atlas != "":
		var maska := "%sopotrebeni_%s.png" % [PODKLADY, atlas]
		if not ResourceLoader.exists(maska): return
		m.set_shader_parameter("maska", load(maska))
	m.set_shader_parameter("kresba", load(KRESBA))
	var t := trida(nazev)
	for k: String in t: m.set_shader_parameter(k, t[k])


static func trida(nazev: String) -> Dictionary:
	for radek in TRIDY:
		if (radek[1] as Array).any(func(z: String) -> bool: return nazev.begins_with(z)): return radek[0]
	return OSTATNI
