class_name Byt
extends Node3D
## Načte byt vyvezený z Blenderu, složí mu povrchy podle povrchy.json a přidá skutečná světla pro odlesky, stíny a paprsky v mlze.

const PODKLADY := "res://podklady/"
## Která část modelu má světlo ve kterém atlasu (stejné rozdělení je v smer/blender/bake.py).
const ATLAS := {"byt": "a", "podlaha": "b", "dveře": "b", "židle": "b", "hráč": "b", "Karel": "b", "drobnosti": "c"}
## Svítící povrchy, které zhasnou s lampami. Kontrolky a obrazovka svítí dál.
const LAMPY: Array[String] = ["stínítko", "světlo linky", "světýlka", "desk_lamp_arm_01_light"]
const VRSTVA_PODLAHY := 2

var popis: Dictionary = {}
var casti: Dictionary[String, MeshInstance3D] = {}
var lampy: Dictionary[String, Array] = {}
var podlaha: ShaderMaterial
var _povrchy: Dictionary[String, Material] = {}


func _ready() -> void:
	popis = JSON.parse_string(FileAccess.get_file_as_string(PODKLADY + "povrchy.json"))
	var model: Node3D = (load(PODKLADY + "byt.glb") as PackedScene).instantiate()
	add_child(model)
	for cast: MeshInstance3D in model.find_children("*", "MeshInstance3D", true, false):
		_obleci(cast)
	_rozsvit()


func hlava(kdo: String) -> Vector3:
	var h: Array = popis.hlavy.get(kdo, [0, 1.7, 0])
	return Vector3(h[0], h[1], h[2])


## Zhasne nebo rozsvítí všechna skutečná světla dané vrstvy. Předpočítané světlo řídí globální parametry shaderů.
func sila_svetel(vrstva: String, sila: float) -> void:
	for s: Light3D in lampy.get(vrstva, []):
		s.light_energy = float(s.get_meta("plna")) * sila
		s.visible = sila > 0.01


func _obleci(cast: MeshInstance3D) -> void:
	var jmeno := String(cast.name).split("_")[0]
	casti[jmeno] = cast
	cast.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
	var atlas: String = ATLAS.get(jmeno, "")
	if jmeno == "podlaha": cast.layers = VRSTVA_PODLAHY
	# Stín postav je už v předpočítaném světle. Jejich dýchání by jinak nutilo kreslit všechny stíny znovu každý snímek.
	if atlas == "" or jmeno in ["hráč", "Karel"]: cast.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for i in cast.mesh.get_surface_count():
		var zdroj := cast.mesh.surface_get_material(i)
		if zdroj: cast.set_surface_override_material(i, _povrch(zdroj.resource_name, jmeno, atlas))


func _povrch(klic: String, cast: String, atlas: String) -> Material:
	var id := klic + "|" + (cast if cast in ["hráč", "Karel", "podlaha"] else atlas)
	if _povrchy.has(id): return _povrchy[id]
	var p: Dictionary = popis.povrchy.get(klic, {})
	var m: Material = _sklenena(p) if p.has("pruhlednost") or (p.has("alfa") and atlas == "") else _pevna(p, cast, atlas)
	m.resource_name = p.get("nazev", klic)
	_povrchy[id] = m
	return m


func _pevna(p: Dictionary, cast: String, atlas: String) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	var shader := "povrch"
	if cast == "podlaha": shader = "podlaha"
	elif p.has("t_svit") and ResourceLoader.exists("res://zivot/monitor.gdshader"): return _obrazovka(p)
	elif p.get("vyrez", false): shader = "postava_vyrez" if cast in ["hráč", "Karel"] else "povrch_vyrez"
	elif cast in ["hráč", "Karel"]: shader = "postava"
	elif p.get("dvojite", false): shader = "povrch_dvojity"
	if not ResourceLoader.exists("res://svet/%s.gdshader" % shader): shader = "povrch_vyrez" if p.get("vyrez", false) else "povrch_dvojity"
	m.shader = load("res://svet/%s.gdshader" % shader)
	for t in ["t_barva", "t_normala", "t_arm", "t_alfa", "t_svit"]:
		if p.has(t): m.set_shader_parameter(t, load(PODKLADY + "textury/" + String(p[t])))
	m.set_shader_parameter("barva", _barva(p.get("barva", [0.5, 0.5, 0.5])))
	m.set_shader_parameter("vrcholy", 1.0 if p.get("vrcholy", false) else 0.0)
	m.set_shader_parameter("sila_normaly", p.get("sila_normaly", 0.0) if p.has("t_normala") else 0.0)
	for k: String in ["drsnost", "kov"]:
		m.set_shader_parameter(k, p.get(k, 0.5 if k == "drsnost" else 0.0))
		if p.has(k + "_kanal"):
			var v := Vector3.ZERO
			v[int(p[k + "_kanal"])] = 1.0
			m.set_shader_parameter(k + "_kanal", v)
	if cast in ["hráč", "Karel"]:
		var kdo := "hrac" if cast == "hráč" else "karel"
		m.set_shader_parameter("hlava", hlava(kdo).y)
		var misto: Array = popis.postavy[kdo]
		m.set_shader_parameter("osa", Vector2(misto[0], misto[1]))
		m.set_shader_parameter("faze", 0.0 if kdo == "hrac" else 0.43)
	for k: String in ["chmyri", "lak", "kuze"]: m.set_shader_parameter(k, p.get(k, 0.0))
	if p.get("nazev", "") in LAMPY: m.set_shader_parameter("s_lampami", 1.0)
	if p.has("svit"): m.set_shader_parameter("svit", _barva(p.svit_barva) * minf(p.svit, 12.0))
	if String(p.get("nazev", "")).begins_with("classic_laptop_screen"):
		# Starý notebook na stole ukazuje zelený terminál.
		m.set_shader_parameter("t_svit", load(PODKLADY + "textury/monitor_barva.png"))
		m.set_shader_parameter("svit", Vector3(0.22, 1.0, 0.55) * 1.6)
	if atlas != "":
		for v: String in ["okno", "lampy", "chodba"]:
			var cesta := "%s%s_%s.exr" % [PODKLADY, v, atlas]
			if ResourceLoader.exists(cesta): m.set_shader_parameter("lm_" + v, load(cesta))
	if cast == "podlaha": podlaha = m
	return m


func _obrazovka(p: Dictionary) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://zivot/monitor.gdshader")
	for u in m.shader.get_shader_uniform_list():
		if u.hint_string.contains("Texture2D") or u.type == TYPE_OBJECT:
			m.set_shader_parameter(u.name, load(PODKLADY + "textury/" + String(p.t_svit)))
			break
	return m


func _sklenena(p: Dictionary) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	var b := _barva(p.get("barva", [1, 1, 1]))
	m.albedo_color = Color(b.x, b.y, b.z).linear_to_srgb()
	m.albedo_color.a = 0.28 if maxf(b.x, maxf(b.y, b.z)) > 0.5 else 0.72
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.roughness = 0.08
	m.metallic_specular = 0.7
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m


## Výkon ve wattech Blenderu převedený na energii světla v Godotu, aby odlesky odpovídaly předpočítanému světlu.
func _rozsvit() -> void:
	for s: Dictionary in popis.svetla:
		# Okno a obrazovku zastoupí odraz v sondě, bodové světlo by v nich udělalo bílou tečku.
		if s.jmeno in ["obloha", "monitor"]: continue
		var l: Light3D
		var energie: float = s.vykon / (4.0 * PI * PI)
		if s.druh == "SPOT" or s.jmeno == "linka":
			var r := SpotLight3D.new()
			r.spot_angle = s.uhel / 2.0 if s.uhel > 0.0 else 75.0
			r.spot_attenuation = 2.0
			r.spot_range = 18.0 if s.jmeno == "paprsky" else 4.0
			l = r
		else:
			var o := OmniLight3D.new()
			o.omni_attenuation = 2.0
			o.omni_range = 7.0
			l = o
			if s.druh == "AREA": energie *= 2.0
		l.name = String(s.jmeno)
		add_child(l, true)
		l.position = _barva(s.misto)
		var smer := _barva(s.smer)
		if l is SpotLight3D: l.look_at(l.position + smer, Vector3.UP if absf(smer.y) < 0.98 else Vector3.RIGHT)
		l.light_color = Color(s.barva[0], s.barva[1], s.barva[2]).linear_to_srgb()
		l.light_energy = energie
		l.set_meta("plna", energie)
		l.shadow_enabled = s.jmeno in ["paprsky", "lampička", "chodba", "stolní lampa"]
		l.shadow_blur = 1.4
		l.light_volumetric_fog_energy = {"paprsky": 1.6, "lampička": 0.5, "chodba": 0.8, "stolní lampa": 0.6}.get(s.jmeno, 0.0)
		if s.jmeno in ["pokoj", "stojací lampa"]: l.light_specular = 0.35
		var vrstva := "okno" if s.jmeno == "paprsky" else "chodba" if s.jmeno == "chodba" else "lampy"
		var seznam: Array = lampy.get_or_add(vrstva, [])
		seznam.append(l)


func _barva(a: Array) -> Vector3:
	return Vector3(a[0], a[1], a[2])
