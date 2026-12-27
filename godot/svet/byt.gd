class_name Byt
extends Node3D
## Načte byt vyvezený z Blenderu, složí mu povrchy podle povrchy.json a přidá skutečná světla pro odlesky, stíny a paprsky v mlze.

const PODKLADY := "res://podklady/"
const TEXTURY := PODKLADY + "textury/"
## Která část modelu má světlo ve kterém atlasu (stejné rozdělení je v smer/blender/bake.py).
const ATLAS := {"byt": "a", "podlaha": "b", "židle": "b", "chodba": "b", "drobnosti": "c"}
## Svítící povrchy, které zhasnou s lampami. Kontrolky a obrazovka svítí dál.
const LAMPY: Array[String] = ["stínítko", "světlo linky", "světýlka", "desk_lamp_arm_01_light"]
const VRSTVA_PODLAHY := 2

var popis: Dictionary = {}
var casti: Dictionary[String, MeshInstance3D] = {}
var lampy: Dictionary[String, Array] = {}
var podlaha: ShaderMaterial
var _povrchy: Dictionary[String, Material] = {}


func _ready() -> void:
	Zastin.zaloz()
	popis = JSON.parse_string(FileAccess.get_file_as_string(PODKLADY + "povrchy.json"))
	var model: Node3D = (load(PODKLADY + "byt.glb") as PackedScene).instantiate()
	add_child(model)
	for cast: MeshInstance3D in model.find_children("*", "MeshInstance3D", true, false):
		_obleci(cast)
	_rozsvit()
	dvere(1.0)


## 0 zavřeno, 1 otevřeno dokořán. Křídlo se otočí kolem pantu a s ním slábne světlo, které z chodby padá do bytu.
func dvere(otevreni: float) -> void:
	var pant := Transform3D(Basis.IDENTITY, Ziva.vektor(popis.pant.misto))
	var uhel := deg_to_rad(popis.pant.uhel) * (otevreni - 1.0)
	casti["dveře"].transform = pant * Transform3D(Basis(Vector3.UP, uhel)) * pant.affine_inverse()
	RenderingServer.global_shader_parameter_set(&"dvere", otevreni)
	# Skutečná lampa dělá na chodbě jen odlesky. Zavřenými dveřmi by se její lesk protáhl na zeď a podlahu v bytě.
	sila_svetel("chodba", smoothstep(0.0, 0.25, otevreni))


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
	if atlas == "" and jmeno != "dveře": cast.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for i in cast.mesh.get_surface_count():
		var zdroj := cast.mesh.surface_get_material(i)
		if zdroj: cast.set_surface_override_material(i, _povrch(zdroj.resource_name, jmeno, atlas))


func _povrch(klic: String, cast: String, atlas: String) -> Material:
	var id := klic + "|" + (cast if cast in ["dveře", "podlaha", "chodba"] else atlas)
	if _povrchy.has(id): return _povrchy[id]
	var p: Dictionary = popis.povrchy.get(klic, {})
	var m: Material = _sklenena(p) if p.has("pruhlednost") or (p.has("alfa") and atlas == "") else _pevna(p, cast, atlas)
	m.resource_name = p.get("nazev", klic)
	_povrchy[id] = m
	return m


func _pevna(p: Dictionary, cast: String, atlas: String) -> ShaderMaterial:
	if p.has("t_svit") and ResourceLoader.exists("res://zivot/monitor.gdshader"): return _obrazovka(p)
	if cast == "dveře":
		var d := Ziva.povrch(p, TEXTURY)
		d.set_shader_parameter("tloustka", 0.12)
		return d
	var m := ShaderMaterial.new()
	var shader := "podlaha" if cast == "podlaha" else "povrch_vyrez" if p.get("vyrez", false) else "povrch_dvojity" if p.get("dvojite", false) else "povrch"
	m.shader = load("res://svet/%s.gdshader" % shader)
	Ziva.vlastnosti(m, p, TEXTURY)
	if p.get("nazev", "") in LAMPY: m.set_shader_parameter("s_lampami", 1.0)
	if cast == "chodba": m.set_shader_parameter("na_chodbe", 1.0)
	if String(p.get("nazev", "")).begins_with("classic_laptop_screen"):
		# Starý notebook na stole ukazuje zelený terminál.
		m.set_shader_parameter("t_svit", load(TEXTURY + "monitor_barva.png"))
		m.set_shader_parameter("svit", Vector3(0.22, 1.0, 0.55) * 1.6)
	if atlas != "":
		for v: String in ["okno", "lampy", "chodba"]: m.set_shader_parameter("lm_" + v, load("%s%s_%s.exr" % [PODKLADY, v, atlas]))
	if cast == "podlaha": podlaha = m
	return m


func _obrazovka(p: Dictionary) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://zivot/monitor.gdshader")
	for u in m.shader.get_shader_uniform_list():
		if u.hint_string.contains("Texture2D") or u.type == TYPE_OBJECT:
			m.set_shader_parameter(u.name, load(TEXTURY + String(p.t_svit)))
			break
	return m


func _sklenena(p: Dictionary) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	var b := Ziva.vektor(p.get("barva", [1, 1, 1]))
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
		l.position = Ziva.vektor(s.misto)
		var smer := Ziva.vektor(s.smer)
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
