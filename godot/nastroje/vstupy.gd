extends SceneTree
## Společný základ zkoušek celé hry: skutečné klávesy a kliky, snímky a sčítání chyb.
## Zkouška běží s vlastní složkou dat (XDG_DATA_HOME), aby nepřepsala hráčův postup. Spouští ji zkus.sh.

var chyby := 0
## Když na sebe kroky navazují, další by po chybě jen čekaly na něco, co nenastane.
var do_prvni_chyby := false
var h: Node


func spust() -> void:
	h = (load("res://hlavni.tscn") as PackedScene).instantiate()
	root.add_child(h)
	current_scene = h
	await cekej(40)


func over(co: String, ok: bool, k_tomu: Variant = null) -> void:
	print("HRA %s %s%s" % ["OK   " if ok else "CHYBA", co, "" if ok or k_tomu == null else "  (%s)" % [k_tomu]])
	if ok: return
	chyby += 1
	if do_prvni_chyby: konec()


func konec() -> void:
	print("HRA chyb: %d" % chyby)
	quit(1 if chyby else 0)


func cekej(snimku: int) -> void:
	for i in snimku: await process_frame


## Čeká, až podmínka platí. Vrátí false, když se nedočká; vteřiny jsou herní, tedy i při zrychlení.
func az(podminka: Callable, nejvys := 30.0) -> bool:
	var zbyva := nejvys
	while not podminka.call():
		await process_frame
		zbyva -= root.get_process_delta_time()
		if zbyva <= 0.0: return false
	return true


func klavesa(k: Key, znak := 0) -> void:
	for dolu: bool in [true, false]:
		var e := InputEventKey.new()
		e.keycode = k; e.physical_keycode = k; e.unicode = znak if dolu else 0; e.pressed = dolu
		Input.parse_input_event(e)
		await process_frame


func drz(k: Key, dolu: bool) -> void:
	var e := InputEventKey.new()
	e.keycode = k; e.physical_keycode = k; e.pressed = dolu
	Input.parse_input_event(e)


func napis(text: String) -> void:
	for z in text: await klavesa(OS.find_keycode_from_string(z.to_upper()), z.unicode_at(0))


func mys(kam: Vector2) -> void:
	var e := InputEventMouseMotion.new()
	e.position = kam; e.global_position = kam
	Input.parse_input_event(e)
	await cekej(3)


func klik(kam: Vector2, b := MOUSE_BUTTON_LEFT) -> void:
	await mys(kam)
	for dolu: bool in [true, false]:
		var e := InputEventMouseButton.new()
		e.button_index = b; e.pressed = dolu; e.position = kam; e.global_position = kam
		Input.parse_input_event(e)
		await cekej(2)


## Klikne na bod ve světě tam, kde ho vidí kamera. Vstup chce body okna, kamera počítá v bodech rozhraní.
func klik_svet(bod: Vector3) -> void:
	await klik(root.get_final_transform() * (h.get("kamera") as Camera3D).unproject_position(bod))


func texty(koren: Node) -> String:
	var ven: PackedStringArray = []
	for n in koren.find_children("*", "Label", true, false) + koren.find_children("*", "RichTextLabel", true, false):
		if (n as CanvasItem).is_visible_in_tree(): ven.append(n.get_parsed_text() if n is RichTextLabel else n.text)
	return "\n".join(ven)


func snimek(jmeno: String) -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): return
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[0].path_join(jmeno + ".png"))
