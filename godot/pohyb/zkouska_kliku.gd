extends SceneTree
## Zkouška skutečnými vstupy: gamescope --backend headless -W 1920 -H 1080 -- godot --path <projekt> --resolution 1920x1080 -s res://pohyb/zkouska_kliku.gd [-- <složka na snímky>]

## Kam by člověk na věc klikl.
const KAM: Dictionary[StringName, Vector3] = {
	&"lednice": Vector3(0.75, 0.8, -4.35), &"sporak": Vector3(2.0, 0.4, -4.33), &"okno": Vector3(2.9, 2.1, -5.1), &"lampicka": Vector3(0.32, 0.85, -3.2),
	&"postel": Vector3(1.1, 0.75, -1.8), &"dvere": Vector3(5.62, 1.9, -3.03), &"karel": Vector3(5.15, 1.2, -2.32), &"gauc": Vector3(3.0, 0.85, -0.3), &"pocitac": Vector3(3.98, 1.1, -4.4),
}

var chyby := 0
var s: Node
var o: Ovladani
var doslo: Array[StringName] = []
var vybrano: Array[StringName] = []
var najeto: Array = [&"", "", Vector2.ZERO]


func _initialize() -> void:
	s = (load("res://pohyb/zkouska_scena.tscn") as PackedScene).instantiate()
	root.add_child(s)
	await _cekej(60)
	o = s.ovladani
	o.dosel.connect(func(m: StringName) -> void: doslo.append(m))
	o.vybrano.connect(func(m: StringName) -> void: vybrano.append(m))
	o.najeto.connect(func(m: StringName, popisek: String, kde: Vector2) -> void: najeto = [m, popisek, kde])
	await _snimek("start")
	for id in KAM:
		var bod: Vector2 = o.kamera.unproject_position(KAM[id])
		await _mys(bod)
		_over("najetí na %s: %s" % [id, najeto[1]], najeto[0] == id and najeto[1] == Mista.SEZNAM[id].popisek and Input.get_current_cursor_shape() == Input.CURSOR_POINTING_HAND, najeto)
		await _snimek("najeto-" + id)
		doslo.clear()
		vybrano.clear()
		_tlacitko(MOUSE_BUTTON_LEFT, bod)
		await _dojdi()
		_over("klik na %s ho tam dovede" % id, vybrano == [id] and doslo == [id] and o.kde == id, [vybrano, doslo, o.kde])
		await _mys(Vector2(960, 200))
		if Mista.SEZNAM[id].has("kotva"): await _cekej(60)
		await _snimek("u-" + id)
	var podlaha: Vector2 = o.kamera.unproject_position(Vector3(4.6, 0, -2.4))
	await _mys(podlaha)
	_over("podlaha nic nezvýrazní", najeto[0] == &"" and Input.get_current_cursor_shape() == Input.CURSOR_ARROW, najeto)
	doslo.clear()
	_tlacitko(MOUSE_BUTTON_LEFT, podlaha)
	await _cekej(14)
	await _snimek("znacka")
	await _dojdi()
	_over("klik na podlahu ho dovede na místo", doslo == [&""] and s.hrac.position.distance_to(Vector3(4.6, 0, -2.4)) < 0.05, s.hrac.position)
	var stal: Vector3 = s.hrac.position
	await _mys(Vector2(608, 1008))
	_tlacitko(MOUSE_BUTTON_LEFT, Vector2(608, 1008))
	await _cekej(20)
	_over("klik do rozhraní světem neprojde", s.hrac.position == stal and najeto[0] == &"", s.hrac.position)
	var kamera: Vector3 = o.kamera.position
	var stred := Vector2(960, 540)
	_tlacitko(MOUSE_BUTTON_RIGHT, stred, true, false)
	for i in 10:
		_pohni(stred + Vector2(i * 14, 0), Vector2(14, 0), MOUSE_BUTTON_MASK_RIGHT)
		await process_frame
	_tlacitko(MOUSE_BUTTON_RIGHT, stred, false, true)
	_tlacitko(MOUSE_BUTTON_WHEEL_UP, stred)
	await _cekej(60)
	_over("pravé tlačítko a kolečko hýbou jen kamerou", s.hrac.position == stal and o.kamera.position.distance_to(kamera) > 0.2, s.hrac.position)
	_klavesa(KEY_LEFT, true)
	await _cekej(40)
	_klavesa(KEY_LEFT, false)
	await _cekej(30)
	_over("šipka doleva ho posune doleva", s.hrac.position.x < stal.x - 0.3, s.hrac.position)
	stal = s.hrac.position
	o.povoleno = false
	await _mys(o.kamera.unproject_position(KAM[&"lednice"]))
	_tlacitko(MOUSE_BUTTON_LEFT, o.kamera.unproject_position(KAM[&"lednice"]))
	_klavesa(KEY_W, true)
	await _cekej(20)
	_klavesa(KEY_W, false)
	_over("vypnuté ovládání nebere myš ani klávesy", s.hrac.position == stal and najeto[0] == &"", s.hrac.position)
	print("KLIKY chyb: %d" % chyby)
	quit(1 if chyby else 0)


func _over(co: String, ok: bool, k_tomu: Variant = "") -> void:
	print("KLIKY %s %s  %s" % ["OK   " if ok else "CHYBA", co, "" if ok else str(k_tomu)])
	if not ok: chyby += 1


func _dojdi() -> void:
	var konec := Time.get_ticks_msec() + 20000
	while doslo.is_empty() and Time.get_ticks_msec() < konec: await process_frame


func _mys(kam: Vector2) -> void:
	_pohni(kam, Vector2.ONE, 0)
	await _cekej(20)


func _pohni(kam: Vector2, o_kolik: Vector2, tlacitka: int) -> void:
	var e := InputEventMouseMotion.new()
	e.position = kam
	e.global_position = kam
	e.relative = o_kolik
	e.button_mask = tlacitka
	Input.parse_input_event(e)


func _tlacitko(b: MouseButton, kde: Vector2, dolu := true, nahoru := true) -> void:
	for stisk: bool in [true, false]:
		if not (dolu if stisk else nahoru): continue
		var e := InputEventMouseButton.new()
		e.button_index = b
		e.pressed = stisk
		e.position = kde
		e.global_position = kde
		Input.parse_input_event(e)


func _klavesa(k: Key, dolu: bool) -> void:
	var e := InputEventKey.new()
	e.keycode = k
	e.physical_keycode = k
	e.pressed = dolu
	Input.parse_input_event(e)


func _cekej(n: int) -> void:
	for i in n: await process_frame


func _snimek(jmeno: String) -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): return
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[0].path_join(jmeno + ".png"))
