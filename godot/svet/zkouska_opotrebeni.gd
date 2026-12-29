extends "res://nastroje/zaklad.gd"
## Zkouška, že žádný povrch v bytě neleskne všude stejně: godot --headless --path godot -s res://svet/zkouska_opotrebeni.gd
## S parametrem "-- soupis" vypíše, co který povrch s jednou drsností dostal.

func _initialize() -> void:
	var byt := Byt.new()
	root.add_child(byt)
	await process_frame
	var soupis := "soupis" in OS.get_cmdline_user_args()
	var videno: Dictionary[String, bool] = {}
	var jedna_drsnost: Dictionary[String, bool] = {}
	var stejne: Array[String] = []
	var bez_masky: Array[String] = []
	# Bere se to, co plocha ve scéně opravdu kreslí, ne to, co si byt připravil.
	for cast: String in byt.casti:
		var veci: MeshInstance3D = byt.casti[cast]
		var atlas: String = "d" if cast == "dveře" else Byt.ATLAS.get(cast, "")
		for i in veci.mesh.get_surface_count():
			var klic := veci.mesh.surface_get_material(i).resource_name
			var p: Dictionary = byt.popis.povrchy[klic]
			var m := veci.get_active_material(i) as ShaderMaterial
			var duvod: String = Opotrebeni.BEZ_OPOTREBENI.get(p.nazev, "")
			videno[klic] = true
			if atlas and not duvod and not p.has("pruhlednost") and not p.has("t_svit"):
				var maska: Texture2D = m.get_shader_parameter("maska") if m else null
				if not maska or maska.resource_path != "res://podklady/opotrebeni_%s.png" % atlas: bez_masky.append("%s (%s)" % [p.nazev, cast])
			if p.has("t_arm"): continue
			# Sklo a obrazovka mají vlastní shader, lesk jim mění jen zašlost a otisky.
			var meni: Array = ["spina", "otisky"] if m and m.shader.resource_path.get_file() in ["sklenice.gdshader", "monitor.gdshader"] else ["skvrny_lesku", "otisky", "skrabance"]
			var cisla: Array = meni.map(func(co: String) -> float: return _cislo(m, co))
			var lesk: float = cisla.max() if m and m.get_shader_parameter("kresba") else 0.0
			if lesk == 0.0 and not duvod: stejne.append("%s (%s)" % [p.nazev, cast])
			if soupis and not jedna_drsnost.has(klic): print("POVRCH %s | %s | %s" % [p.nazev, cast, duvod if duvod else ", ".join(range(meni.size()).map(func(k: int) -> String: return "%s %.2f" % [meni[k], cisla[k]]))])
			jedna_drsnost[klic] = true
	var mimo: Array = byt.popis.povrchy.keys().filter(func(k: String) -> bool: return not videno.has(k))
	over("zkouška vidí všechny povrchy bytu, i ty s jednou drsností", mimo.is_empty() and not jedna_drsnost.is_empty(), mimo)
	over("každý z nich má nerovný lesk, nebo důvod, proč ne", stejne.is_empty(), stejne)
	over("pevné povrchy mají masku svého atlasu", bez_masky.is_empty(), bez_masky)
	over("opotřebení je v nastavení hry a zapnuté", ProjectSettings.get_setting("shader_globals/opotrebeni").value == Vector2.ONE)

	var nazvy: Array = byt.popis.povrchy.values().map(func(p: Dictionary) -> String: return p.nazev)
	var zbytecne: Array = Opotrebeni.TRIDY.reduce(func(a: Array, radek: Array) -> Array: return a + radek[1], []).filter(
		func(z: String) -> bool: return not nazvy.any(func(n: String) -> bool: return n.begins_with(z)))
	over("třídy nemluví o povrchu, který v bytě není", zbytecne.is_empty(), zbytecne)
	konec()


func _cislo(m: ShaderMaterial, co: String) -> float:
	var v: Variant = m.get_shader_parameter(co) if m else null
	return v if v != null else 0.0
