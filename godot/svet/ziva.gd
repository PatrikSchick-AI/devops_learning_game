class_name Ziva
extends RefCounted
## Materiály pro to, co se v bytě hýbe. Povrchy jsou stejné jako v bytě, jen světlo se čte z objemu podle místa, kde věc zrovna je.
## Povrch s "vlastni_stin": true má v průhlednosti barvy vrcholů zastínění tělem samotným (podpaží, kapuce, pod bradou): 1 nic, 0 tma.

const PODKLADY := "res://podklady/"
const VLASY: Array[String] = ["vlasy", "vousy", "kštice"]

static var _objem: Dictionary = {}


## Oblékne postavu. `povrchy` je slovník jméno materiálu v glb: popis, tedy obsah klíče "povrchy" z povrchy.json, `textury` je složka s obrázky.
static func oblec(koren: Node3D, povrchy: Dictionary, textury: String) -> void:
	var hotove: Dictionary[String, ShaderMaterial] = {}
	var casti := koren.find_children("*", "MeshInstance3D", true, false)
	if koren is MeshInstance3D: casti.append(koren)
	for cast: MeshInstance3D in casti:
		# Rozptýlené světlo je v objemu a stín pod postavou dělá Zastin. Skutečný stín by nutil kreslit celý byt pro každou lampu v každém snímku.
		cast.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		cast.gi_mode = GeometryInstance3D.GI_MODE_DISABLED
		for i in cast.mesh.get_surface_count():
			var zdroj := cast.mesh.surface_get_material(i)
			if zdroj == null: continue
			var klic := zdroj.resource_name
			if not hotove.has(klic): hotove[klic] = povrch(povrchy.get(klic, {}), textury)
			cast.set_surface_override_material(i, hotove[klic])


static func povrch(p: Dictionary, textury: String) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = load("res://svet/ziva_vyrez.gdshader" if p.get("vyrez", false) else "res://svet/ziva.gdshader")
	vlastnosti(m, p, textury)
	var nazev := String(p.get("nazev", ""))
	if p.get("vyrez", false) or VLASY.any(func(v: String) -> bool: return v in nazev): m.set_shader_parameter("vlasy", 1.0)
	if p.get("vlastni_stin", false): m.set_shader_parameter("vlastni_stin", 1.0)
	return m


## Popis povrchu z povrchy.json přepsaný do shaderu. Stejně ho používá byt i postavy.
static func vlastnosti(m: ShaderMaterial, p: Dictionary, textury: String) -> void:
	Zastin.zaloz()
	m.resource_name = p.get("nazev", "")
	if _objem.is_empty(): _objem = JSON.parse_string(FileAccess.get_file_as_string(PODKLADY + "objem.json"))
	m.set_shader_parameter("objem", load(PODKLADY + "objem.exr"))
	for k: String in ["krok", "roh"]: m.set_shader_parameter("objem_" + k, _objem[k])
	for k: String in ["pocatek", "pocet", "zed", "paprsky", "barva_paprsku", "lampa_chodby"]: m.set_shader_parameter("objem_" + k, vektor(_objem[k]))
	for t: String in ["t_barva", "t_normala", "t_arm", "t_alfa", "t_svit"]:
		if p.has(t): m.set_shader_parameter(t, load(textury.path_join(p[t])))
	m.set_shader_parameter("barva", vektor(p.get("barva", [0.5, 0.5, 0.5])))
	m.set_shader_parameter("vrcholy", 1.0 if p.get("vrcholy", false) else 0.0)
	m.set_shader_parameter("sila_normaly", p.get("sila_normaly", 0.0) if p.has("t_normala") else 0.0)
	for k: String in ["drsnost", "kov"]:
		m.set_shader_parameter(k, p.get(k, 0.5 if k == "drsnost" else 0.0))
		if p.has(k + "_kanal"):
			var v := Vector3.ZERO
			v[int(p[k + "_kanal"])] = 1.0
			m.set_shader_parameter(k + "_kanal", v)
	for k: String in ["chmyri", "lak", "kuze"]: m.set_shader_parameter(k, p.get(k, 0.0))
	if p.has("svit"): m.set_shader_parameter("svit", vektor(p.svit_barva) * minf(p.svit, 12.0))


static func vektor(a: Array) -> Vector3:
	return Vector3(a[0], a[1], a[2])
