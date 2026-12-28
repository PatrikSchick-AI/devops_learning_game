extends SceneTree
## Společný základ zkoušek: posílá skutečné klávesy a myš, čeká, fotí a sčítá chyby. Celou hru spouští až vstupy.gd.

var chyby := 0
## Když na sebe kroky navazují, další by po chybě jen čekaly na něco, co nenastane.
var do_prvni_chyby := false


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


# ---------------------------------------------------------------- jednotlivé vstupy, body jsou v okně

func posli_klavesu(k: Key, dolu: bool, znak := "", ctrl := false, shift := false) -> void:
	var e := InputEventKey.new()
	e.keycode = k
	e.physical_keycode = k
	e.unicode = znak.unicode_at(0) if znak and dolu else 0
	e.ctrl_pressed = ctrl
	e.shift_pressed = shift
	e.pressed = dolu
	Input.parse_input_event(e)


func posli_pohyb(kam: Vector2, drzi := 0, o_kolik := Vector2.ZERO) -> void:
	var e := InputEventMouseMotion.new()
	e.position = kam
	e.global_position = kam
	e.relative = o_kolik
	e.button_mask = drzi
	Input.parse_input_event(e)


func posli_tlacitko(kam: Vector2, dolu: bool, b := MOUSE_BUTTON_LEFT) -> void:
	var e := InputEventMouseButton.new()
	e.button_index = b
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if dolu and b == MOUSE_BUTTON_LEFT else 0
	e.pressed = dolu
	e.position = kam
	e.global_position = kam
	Input.parse_input_event(e)


# ---------------------------------------------------------------- celá gesta

func klavesa(k: Key, znak := "") -> void:
	for dolu: bool in [true, false]:
		posli_klavesu(k, dolu, znak)
		await process_frame


func napis(text: String) -> void:
	for z in text: await klavesa(OS.find_keycode_from_string(z.to_upper()), z)


func mys(kam: Vector2) -> void:
	posli_pohyb(kam)
	await cekej(3)


func klik(kam: Vector2, b := MOUSE_BUTTON_LEFT) -> void:
	await mys(kam)
	for dolu: bool in [true, false]:
		posli_tlacitko(kam, dolu, b)
		await cekej(2)


## Tažení se stisknutým pravým tlačítkem, tak se otáčí kamera.
func tah(odkud: Vector2, o_kolik: Vector2, kolikrat: int) -> void:
	posli_tlacitko(odkud, true, MOUSE_BUTTON_RIGHT)
	for i in kolikrat:
		posli_pohyb(odkud + o_kolik * i, MOUSE_BUTTON_MASK_RIGHT, o_kolik)
		await process_frame
	posli_tlacitko(odkud, false, MOUSE_BUTTON_RIGHT)


## Uloží obraz do složky z prvního parametru. Bez ní nic nefotí.
func snimek(jmeno: String) -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): return
	await RenderingServer.frame_post_draw
	if root.get_texture().get_image().save_png(a[0].path_join(jmeno + ".png")) != OK: over("snímek %s jde uložit do %s" % [jmeno, a[0]], false)
