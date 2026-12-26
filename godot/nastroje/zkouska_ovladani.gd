extends SceneTree
## Projde ovládání ukázky skutečnými vstupy a ohlásí, co nesedí: godot --path <projekt> -s res://nastroje/zkouska_ovladani.gd [-- <složka na snímky>]

var chyby := 0
var h: Node


func _initialize() -> void:
	h = (load("res://hlavni.tscn") as PackedScene).instantiate()
	root.add_child(h)
	await _cekej(60)
	var hud: Node = h.get("hud")
	_over("části scény", h.get("mesto") != null and h.get("sklo") != null and hud != null)
	var kam: Camera3D = h.get_node("Kamera")
	var texty := func() -> String: return " ".join(hud.find_children("*", "Label", true, false).map(func(l: Label) -> String: return l.text) + hud.find_children("*", "RichTextLabel", true, false).map(func(l: RichTextLabel) -> String: return l.get_parsed_text()))
	_over("první věta Karla", "mám pizzu" in texty.call())
	_klavesa(KEY_E); await _cekej(30)
	_over("E otevře další větu", "sešitu" in texty.call())
	await _snimek("e")
	var pred: float = h.get("minuty")
	await _cekej(60)
	_over("čas běží", h.get("minuty") > pred)
	_klavesa(KEY_SPACE); await _cekej(5)
	pred = h.get("minuty"); await _cekej(40)
	_over("mezerník zastaví čas", is_equal_approx(h.get("minuty"), pred))
	_klavesa(KEY_L); await _cekej(60)
	_over("L zhasne", is_zero_approx(h.get("lampy_sviti")))
	await _snimek("tma")
	_klavesa(KEY_L); await _cekej(60)
	_over("L rozsvítí", is_equal_approx(h.get("lampy_sviti"), 1.0))
	var t := kam.global_position
	_tlacitko(MOUSE_BUTTON_RIGHT, true); await _cekej(2)
	for i in 20:
		var m := InputEventMouseMotion.new()
		m.position = Vector2(960 + i * 12, 540); m.relative = Vector2(12, 0); m.button_mask = MOUSE_BUTTON_MASK_RIGHT
		root.push_input(m); await process_frame
	_tlacitko(MOUSE_BUTTON_RIGHT, false); await _cekej(60)
	_over("tažení otočí kameru", kam.global_position.distance_to(t) > 0.2)
	await _snimek("otoceno")
	for i in 5: _tlacitko(MOUSE_BUTTON_WHEEL_UP, true); _tlacitko(MOUSE_BUTTON_WHEEL_UP, false); await _cekej(6)
	await _cekej(60)
	await _snimek("blizko")
	_klavesa(KEY_HOME); await _cekej(120)
	_over("Home vrátí pohled", kam.global_position.distance_to(t) < 0.03)
	pred = h.get("minuty")
	_klavesa(KEY_N); await _cekej(10)
	_over("N posune čas o tři hodiny", absf(h.get("minuty") - pred - 180.0) < 5.0)
	_klavesa(KEY_H); await _cekej(40)
	await _snimek("bez_hud")
	print("OVLADANI chyb: %d" % chyby)
	quit(1 if chyby else 0)


func _over(co: String, ok: bool) -> void:
	print("OVLADANI %s %s" % ["OK   " if ok else "CHYBA", co])
	if not ok: chyby += 1


func _klavesa(k: Key) -> void:
	for dolu: bool in [true, false]:
		var e := InputEventKey.new()
		e.keycode = k; e.physical_keycode = k; e.pressed = dolu
		root.push_input(e)


func _tlacitko(b: MouseButton, dolu: bool) -> void:
	var e := InputEventMouseButton.new()
	e.button_index = b; e.pressed = dolu; e.position = Vector2(960, 540)
	root.push_input(e)


func _cekej(n: int) -> void:
	for i in n: await process_frame


func _snimek(jmeno: String) -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): return
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[0].path_join(jmeno + ".png"))
