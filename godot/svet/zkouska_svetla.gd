extends SceneTree
## Zkouška světla opravdovými shadery, potřebuje grafiku:
## gamescope --backend headless -W 256 -H 256 -- godot --path godot --resolution 256x256 -s res://svet/zkouska_svetla.gd

const POD_LINKOU := Vector3(1.62, 1.2, -4.6)  # svítí tu zářivka pod poličkou
const CHODBA := Vector3(6.28, 1.2, -3.07)
const LAMPA_CHODBY := Vector3(6.53, 2.45, -3.40)
const ZA_DVERMI := Vector3(5.2, 1.2, -2.3)
const KOUT := Vector3(4.95, 1.2, -4.45)  # u okna, za rovinou zdi s dveřmi, ale pořád v bytě

var chyby := 0
var byt := Byt.new()
var kamera := Camera3D.new()
var sonda := MeshInstance3D.new()


func _initialize() -> void:
	root.use_hdr_2d = true  # hodnoty z obrazu jsou pak rovnou množství světla
	root.add_child(byt)
	root.add_child(kamera)
	kamera.environment = Environment.new()
	kamera.near = 0.01
	kamera.cull_mask = 0xfffff & ~524288  # bez téhle vrstvy je to obyčejná kamera, s ní by to byla odrazová a podlahu by vynechala
	var koule := SphereMesh.new()
	koule.radius = 0.03
	koule.height = 0.06
	koule.material = StandardMaterial3D.new()
	koule.material.resource_name = "bila"
	sonda.mesh = koule
	root.add_child(sonda)
	Ziva.oblec(sonda, {"bila": {"barva": [1.0, 1.0, 1.0], "drsnost": 1.0}}, "")
	await process_frame
	for l: Light3D in byt.find_children("*", "Light3D", true, false): l.light_specular = 0.0

	_over("v bytě nejsou zapečené postavy", not byt.casti.has("hráč") and not byt.casti.has("Karel"), byt.casti.keys())

	_vrstvy(0, 0, 0)
	var tma := await _svetlo(POD_LINKOU, Vector3.UP)
	_over("bez světel je tma", tma < 0.001, tma)

	_vrstvy(0, 1, 0)
	var shora := await _svetlo(POD_LINKOU, Vector3.UP)
	var zdola := await _svetlo(POD_LINKOU, Vector3.DOWN)
	_over("pod linkou svítí strana k zářivce", shora > 0.1 and shora > 2.0 * zdola, [shora, zdola])
	var dal := await _svetlo(POD_LINKOU + Vector3(0, 0, 1.2), Vector3.UP)
	_over("dál od linky je světla míň", dal < 0.5 * shora, [shora, dal])

	_vrstvy(0, 0, 1)
	var ke_dverim := (CHODBA - ZA_DVERMI).normalized()
	var venku := await _svetlo(CHODBA, Vector3.UP)
	var uvnitr := await _svetlo(ZA_DVERMI, ke_dverim)
	_over("na chodbě se svítí a otevřenými dveřmi to jde dovnitř", venku > 0.1 and uvnitr > 0.02, [venku, uvnitr])
	Zastin.nastav([_koule(ZA_DVERMI + (LAMPA_CHODBY - ZA_DVERMI).normalized() * 0.8, 0.3)])
	var za_nekym := await _svetlo(ZA_DVERMI, ke_dverim)
	_over("postava ve dveřích světlo z chodby zastíní", za_nekym < 0.75 * uvnitr, [uvnitr, za_nekym])
	Zastin.nastav([])
	byt.dvere(0.0)
	var venku_zavreno := await _svetlo(CHODBA, Vector3.UP)
	var uvnitr_zavreno := await _svetlo(ZA_DVERMI, ke_dverim)
	var kout := await _svetlo(KOUT, Vector3.UP)
	_over("zavřené dveře nic nepustí do bytu", uvnitr_zavreno < 0.001 and kout < 0.001, [uvnitr_zavreno, kout])
	_over("na chodbě se se zavřenými dveřmi svítí dál", absf(venku_zavreno - venku) < 0.03 * venku, [venku, venku_zavreno])
	# Boční stěna chodby přesahuje v rohu u okna kousek do bytu.
	var spara := await _povrch(Vector3(5.3, 1.6, -4.53), Vector3(-0.15, 0, 0.25))
	_over("ani do spáry v rohu u okna", spara < 0.002, spara)
	var kridlo := byt.casti["dveře"]
	var stred := kridlo.transform * kridlo.get_aabb().get_center()
	var z: Array = JSON.parse_string(FileAccess.get_file_as_string("res://podklady/objem.json")).zed
	_over("zavřené křídlo leží v rovině zdi", absf(stred.x * z[0] + stred.z * z[1] + z[2]) < 0.12, stred)
	byt.dvere(1.0)
	_over("otevřené křídlo je tam, kde bylo postavené", kridlo.transform.is_equal_approx(Transform3D.IDENTITY), kridlo.transform)

	_vrstvy(1, 1, 1)
	var bod := Vector3(4.6, 0, -1.9)
	var prazdna := await _povrch(bod, Vector3(0, 0.5, 0.05))
	var bokem := await _povrch(bod + Vector3(0.6, 0, 0.7), Vector3(0, 0.5, 0.05))
	Zastin.nastav([_koule(bod + Vector3(0.05, 0.12, 0), 0.1)])
	var pod := await _povrch(bod, Vector3(0, 0.5, 0.05))
	var bokem_potom := await _povrch(bod + Vector3(0.6, 0, 0.7), Vector3(0, 0.5, 0.05))
	_over("podlaha pod postavou ztmavne", pod < 0.7 * prazdna, [prazdna, pod])
	_over("opodál se nic nezmění", absf(bokem_potom - bokem) < 0.03 * bokem, [bokem, bokem_potom])

	print("SVĚTLO: ", "v pořádku" if chyby == 0 else "%d chyb" % chyby)
	quit(mini(chyby, 1))


func _vrstvy(okno: float, lampy: float, chodba: float) -> void:
	for v: Array in [["okno", okno], ["lampy", lampy], ["chodba", chodba]]: RenderingServer.global_shader_parameter_set("svetlo_" + v[0], Vector3.ONE * v[1])


func _koule(kde: Vector3, polomer: float) -> Vector4:
	return Vector4(kde.x, kde.y, kde.z, polomer)


## Kolik světla dopadá v místě na plochu, která se dívá daným směrem.
func _svetlo(kde: Vector3, smer: Vector3) -> float:
	sonda.position = kde
	return await _bod(kde, kde + smer * 0.2)


## Jas povrchu bytu v daném místě při pohledu z odstupu.
func _povrch(kde: Vector3, odstup: Vector3) -> float:
	sonda.position = Vector3(0, -5, 0)
	return await _bod(kde, kde + odstup)


func _bod(kam: Vector3, odkud: Vector3) -> float:
	kamera.look_at_from_position(odkud, kam, Vector3.UP if absf((kam - odkud).normalized().y) < 0.95 else Vector3.FORWARD)
	for i in 4: await process_frame
	await RenderingServer.frame_post_draw
	var o := root.get_texture().get_image()
	o.convert(Image.FORMAT_RGBAF)
	o = o.get_region(Rect2i(o.get_size() / 2 - Vector2i(8, 8), Vector2i(16, 16)))
	o.resize(1, 1, Image.INTERPOLATE_TRILINEAR)
	var c := o.get_pixel(0, 0)
	return (c.r + c.g + c.b) / 3.0


func _over(co: String, plati: bool, mame: Variant) -> void:
	if not plati: chyby += 1
	print("%s %s  %s" % ["ok   " if plati else "CHYBA", co, mame])
