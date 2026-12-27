extends SceneTree
## Společný základ všeho, co si samo spustí celou hru: skutečné klávesy a kliky, snímky a sčítání chyb.
## Běží jen s vlastní složkou dat (XDG_DATA_HOME), aby nepřepsala hráčův postup. Zkoušky pouští zkus.sh.

var chyby := 0
## Když na sebe kroky navazují, další by po chybě jen čekaly na něco, co nenastane.
var do_prvni_chyby := false
var h: Node


func _initialize() -> void:
	var data := OS.get_environment("XDG_DATA_HOME").simplify_path()
	if not data.is_absolute_path() or data == OS.get_environment("HOME").path_join(".local/share").simplify_path():
		printerr("Tohle by přepsalo tvůj rozehraný postup. Pusť to s vlastní složkou dat: XDG_DATA_HOME=$(mktemp -d) godot …")
		return quit(2)
	zkouska()


## Přepíše ji každá zkouška i každé měření.
func zkouska() -> void:
	pass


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


## Dohraje rozehranou misi podle pátého stupně nápovědy, tedy podle toho, co vidí i hráč. Vrátí, jestli je hotová.
func dohraj_misi(most: Most) -> bool:
	for i in 60:
		if most.stav.mise.faze != "run": break
		var ted: Dictionary = most.stav.mise.ted
		if ted.stupen < 5:
			await most.zeptej_se({"co": "napoveda", "id": ted.id})
			continue
		for akce: Dictionary in ted.reseni:
			await most.zeptej_se({"co": "preruseni"} if akce.get("klavesy") else {"co": "odpoved" if most.stav.terminal.otazka else "radek", "text": akce.prikaz})
			if akce.get("soubor"):
				await most.zeptej_se({"co": "uloz_soubor", "text": akce.obsah})
				await most.zeptej_se({"co": "zavri_editor"})
			if most.stav.mise.faze != "run" or most.stav.mise.ted.id != ted.id: break
	return most.stav.mise.faze == "done"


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
