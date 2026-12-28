extends "res://nastroje/zaklad.gd"
## Zkouška, že žádný povrch v bytě neleskne všude stejně: godot --headless --path godot -s res://svet/zkouska_opotrebeni.gd
## S parametrem "-- soupis" vypíše, co který povrch s jednou drsností dostal.

func _initialize() -> void:
	var byt := Byt.new()
	root.add_child(byt)
	await process_frame
	var soupis := "soupis" in OS.get_cmdline_user_args()
	var jedna_drsnost := 0
	var stejne: Array[String] = []
	for id: String in byt._povrchy:
		var p: Dictionary = byt.popis.povrchy[id.get_slice("|", 0)]
		if p.has("t_arm"): continue
		jedna_drsnost += 1
		var m: ShaderMaterial = byt._povrchy[id]
		var duvod: String = Opotrebeni.BEZ_OPOTREBENI.get(p.nazev, "")
		var lesk := maxf(_cislo(m, "skvrny_lesku"), _cislo(m, "otisky")) if m.get_shader_parameter("kresba") else 0.0
		if lesk == 0.0 and not duvod: stejne.append(p.nazev)
		if soupis: print("POVRCH %s | %s | %s" % [p.nazev, id.get_slice("|", 1), duvod if duvod else "skvrny lesku %.2f, otisky %.2f, škrábance %.2f" % [_cislo(m, "skvrny_lesku"), _cislo(m, "otisky"), _cislo(m, "skrabance")]])
	var v_bytu: Array = byt._povrchy.keys().map(func(id: String) -> String: return id.get_slice("|", 0))
	var mimo: Array = byt.popis.povrchy.keys().filter(func(k: String) -> bool: return k not in v_bytu)
	over("zkouška vidí všechny povrchy bytu, i ty s jednou drsností", mimo.is_empty() and jedna_drsnost > 0, mimo)
	over("každý z nich má nerovný lesk, nebo důvod, proč ne", stejne.is_empty(), stejne)

	var chybi: Array[String] = []
	for id: String in byt._povrchy:
		var m := byt._povrchy[id] as ShaderMaterial
		if m.shader.resource_path.get_file() in ["sklenice.gdshader", "monitor.gdshader"] or m.resource_name in Opotrebeni.BEZ_OPOTREBENI: continue
		if not m.get_shader_parameter("maska"): chybi.append(id)
	over("pevné povrchy mají masku svého atlasu", chybi.is_empty(), chybi)
	over("opotřebení je v nastavení hry a zapnuté", ProjectSettings.get_setting("shader_globals/opotrebeni").value == Vector2.ONE)

	var nazvy: Array = byt.popis.povrchy.values().map(func(p: Dictionary) -> String: return p.nazev)
	var zbytecne: Array = Opotrebeni.TRIDY.reduce(func(a: Array, radek: Array) -> Array: return a + radek[1], []).filter(
		func(z: String) -> bool: return not nazvy.any(func(n: String) -> bool: return n.begins_with(z)))
	over("třídy nemluví o povrchu, který v bytě není", zbytecne.is_empty(), zbytecne)
	konec()


func _cislo(m: ShaderMaterial, co: String) -> float:
	var v: Variant = m.get_shader_parameter(co)
	return v if v != null else 0.0
