extends "res://nastroje/vstupy.gd"
## Nahraje do WAV, co hráč uslyší: večer v bytě, práci u počítače, noc s výpadkem a ráno. Nic přitom nehraje nahlas:
##   XDG_DATA_HOME=$(mktemp -d) godot --headless --path godot -s res://nastroje/nahraj_zvuk.gd -- <složka>
## K nahrávce zapíše vedle i časy všech zvuků, ať jde poznat, co je co.

var _nahravac := AudioEffectRecord.new()
var _od := 0
var _zapis: PackedStringArray = []


func zkouska() -> void:
	do_prvni_chyby = true
	var kam := OS.get_cmdline_user_args()
	if kam.is_empty():
		printerr("Chybí složka, kam nahrávku uložit.")
		return quit(2)
	var chyba := DirAccess.make_dir_recursive_absolute(kam[0])
	if chyba != OK:
		printerr("Složku %s nejde založit: %s" % [kam[0], error_string(chyba)])
		return quit(2)
	AudioServer.add_bus_effect(0, _nahravac)
	await spust()
	var zvuk: Zvuk = h.get("zvuk")
	poslouchej(zvuk, func(jmeno: StringName) -> void: _zapis.append("%7.2f  %s" % [(Time.get_ticks_msec() - _od) / 1000.0, jmeno]))
	zvuk.hudba.hraje.connect(func(jmeno: StringName) -> void: _zapis.append("%7.2f  hudba %s" % [(Time.get_ticks_msec() - _od) / 1000.0, jmeno]))
	for cast: Array in [["1-vecer", _vecer], ["2-pocitac", _pocitac], ["3-noc-a-rano", _noc]]:
		_zapis.clear()
		_od = Time.get_ticks_msec()
		_nahravac.set_recording_active(true)
		await cast[1].call()
		_nahravac.set_recording_active(false)
		var casy := FileAccess.open(kam[0].path_join(cast[0] + ".txt"), FileAccess.WRITE)
		over("nahrávka %s je uložená" % cast[0], _nahravac.get_recording().save_to_wav(kam[0].path_join(cast[0] + ".wav")) == OK and casy and casy.store_string("\n".join(_zapis) + "\n"))
	konec()


func _vecer() -> void:
	await create_timer(5.0).timeout
	await klavesa(KEY_E)
	for i in 6:
		await create_timer(2.2).timeout
		if je_voleb(3): break
		await klavesa(KEY_SPACE)
	await klavesa(KEY_1)
	await az(func() -> bool:
		if po_rozhovoru(): return true
		if Engine.get_process_frames() % 150 == 0: klavesa(KEY_SPACE)
		return false, 60.0)
	over("Karel odejde", await az(func() -> bool: return not karel.visible))
	await _jdi_a_delej(&"lednice", &"pizza")
	await _jdi_a_delej(&"sporak", &"kafe")
	await _jdi_a_delej(&"okno", &"okno")
	await _jdi_a_delej(&"gauc", &"odpocinek")
	ovladani.jdi_k(&"pocitac")
	over("sedí u počítače", await az(func() -> bool: return ovladani.kde == &"pocitac"))
	await create_timer(1.0).timeout


func _jdi_a_delej(misto: StringName, id: StringName) -> void:
	ovladani.jdi_k(misto)
	over("dojde k místu %s" % misto, await az(func() -> bool: return ovladani.kde == misto))
	await cekej(20)
	if hud.get("_nabidka").otevreno:
		await klavesa((KEY_1 + hra.mozne_akce(misto).map(func(a: Dictionary) -> StringName: return a.id).find(id)) as Key)
	await cekej(5)
	over("činnost %s doběhne" % id, await az(v_byte))
	await create_timer(1.5).timeout


func _pocitac() -> void:
	await klavesa(KEY_1)
	over("otevře se terminál", await az(func() -> bool: return pocitac.je_otevreny))
	await most.zeptej_se({"co": "start"})
	await create_timer(3.0).timeout
	for prikaz: String in ["ls", "pwd", "ls"]:
		for z in prikaz:
			await klavesa(OS.find_keycode_from_string(z.to_upper()), z)
			await create_timer(randf_range(0.09, 0.22)).timeout
		await klavesa(KEY_ENTER)
		await create_timer(1.2).timeout
	over("mise je dohraná", await dohraj_misi(), most.stav.mise.faze)
	await create_timer(4.0).timeout
	for i in 4:
		if not pocitac.je_otevreny: break
		await klavesa(KEY_ESCAPE)
		await cekej(10)
	over("zpátky v bytě", await az(v_byte))
	await create_timer(3.0).timeout


func _noc() -> void:
	ovladani.jdi_k(&"postel")
	over("lehne si", await az(func() -> bool: return ovladani.kde == &"postel"))
	await cekej(15)
	await klavesa(KEY_1)
	over("vzbudí ho výpadek", await az(func() -> bool: return hud.get("_budik").zvoni, 60.0))
	await create_timer(6.0).timeout
	await klavesa(KEY_E)
	over("ráno přijde report", await az(func() -> bool: return hud.get("_report").otevreno, 120.0))
	await create_timer(4.0).timeout
	await klavesa(KEY_E)
	over("vstane", await az(v_byte))
	await create_timer(25.0).timeout
