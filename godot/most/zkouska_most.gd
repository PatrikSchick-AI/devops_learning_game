extends "res://nastroje/zaklad.gd"
## Zkouška spojení s terminálovou hrou: godot --headless --path godot -s res://most/zkouska_most.gd

const SOUBOR := "user://zkouska-most.json"


func _initialize() -> void:
	await process_frame  # uzly dostanou _ready až se stromem
	_uklid()
	var most := _novy()
	var udalosti: Array = []
	most.udalosti.connect(func(u: Array) -> void: udalosti.append_array(u))
	var o: Dictionary = await most.zeptej_se({"co": "stav"})
	over("nová hra začíná úvodem první mise", o.ok and o.stav.mise.faze == "intro" and o.stav.mise.cislo == "01")
	most.cas = {"den": 1, "minuty": 21 * 60 + 5.0}
	o = await most.zeptej_se({"co": "start"})
	over("hodiny serverů jdou podle bytu", o.stav.hodiny == "21:05")
	o = await most.zeptej_se({"co": "radek", "text": "echo Příliš žluťoučký kůň"})
	over("diakritika projde tam i zpět", o.stav.terminal.radky[-1].casti[0].text == "Příliš žluťoučký kůň")
	o = await most.zeptej_se({"co": "nesmysl"})
	over("neznámý dotaz je chyba, ne pád", not o.ok and most.bezi)
	await most.zeptej_se({"co": "radek", "text": "ssh deploy@203.0.113.11"})
	o = await most.zeptej_se({"co": "odpoved", "text": "yes"})
	over("první krok mise je hotový", udalosti.any(func(u: Dictionary) -> bool: return u.type == "step"))
	o = await most.zeptej_se({"co": "napoveda", "id": "clone"})
	over("nápověda dorazí ke správnému kroku", o.ok and o.stav.mise.ted.id == "clone" and o.stav.mise.ted.stupen == 1)
	o = await most.zeptej_se({"co": "napoveda", "id": "login"})
	over("nápověda k cizímu kroku se odmítne nahlas", o.get("odmitnuto", false) and o.stav.mise.ted.stupen == 1)
	# Deset dotazů naráz: odpovědi musí přijít ve stejném pořadí.
	var poradi: Array[int] = []
	for i in 10: most.posli({"co": "radek", "text": "echo %d" % i}, func(_o: Dictionary) -> void: poradi.append(i))
	while poradi.size() < 10: await process_frame
	over("odpovědi drží pořadí", poradi == range(10))
	await _zavri(most)
	most = _novy()
	o = await most.zeptej_se({"co": "stav"})
	over("postup přežije zavření hry", o.stav.mise.faze == "run" and o.stav.mise.kroky[0].stav == "hotovo" and o.stav.terminal.server == "vps-01")
	var pady: Array[String] = []
	most.spadlo.connect(func(d: String) -> void: pady.append(d))
	OS.kill(most.get("_pid"))
	var od := Time.get_ticks_msec()
	while pady.is_empty() and Time.get_ticks_msec() - od < 5000: await process_frame
	o = await most.zeptej_se({"co": "stav"})
	over("pád procesu se ohlásí a dotaz nezůstane viset", pady.size() == 1 and not o.ok)
	most.znovu()
	o = await most.zeptej_se({"co": "stav"})
	over("po pádu jde most spustit znovu a postup zůstal", o.ok and o.stav.mise.kroky[0].stav == "hotovo")
	await _zavri(most)
	_uklid()
	konec()


func _novy() -> Most:
	var m := Most.new()
	m.soubor = SOUBOR
	root.add_child(m)
	return m


func _zavri(m: Most) -> void:
	m.queue_free()
	await m.tree_exited


func _uklid() -> void:
	if FileAccess.file_exists(SOUBOR): DirAccess.remove_absolute(ProjectSettings.globalize_path(SOUBOR))
