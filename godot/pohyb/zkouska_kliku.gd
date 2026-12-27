extends "res://nastroje/zaklad.gd"
## Kam postava dojde po kliku a co s ní udělá kamera a klávesy, skutečnými vstupy: nastroje/zkus.sh pohyb/zkouska_kliku [složka na snímky]

## Kam by člověk na věc klikl.
const KAM: Dictionary[StringName, Vector3] = {
	&"lednice": Vector3(0.75, 0.8, -4.35), &"sporak": Vector3(2.0, 0.4, -4.33), &"okno": Vector3(2.9, 2.1, -5.1), &"lampicka": Vector3(0.32, 0.85, -3.2),
	&"postel": Vector3(1.1, 0.75, -1.8), &"dvere": Vector3(5.62, 1.9, -3.03), &"karel": Vector3(5.15, 1.2, -2.32), &"gauc": Vector3(3.0, 0.85, -0.3), &"pocitac": Vector3(3.98, 1.1, -4.4),
}

var s: Node
var o: Ovladani
var doslo: Array[StringName] = []
var vybrano: Array[StringName] = []
var najeto: Array = [&"", "", Vector2.ZERO]


func _initialize() -> void:
	s = (load("res://pohyb/zkouska_scena.tscn") as PackedScene).instantiate()
	root.add_child(s)
	await cekej(60)
	o = s.ovladani
	o.dosel.connect(func(m: StringName) -> void: doslo.append(m))
	o.vybrano.connect(func(m: StringName) -> void: vybrano.append(m))
	o.najeto.connect(func(m: StringName, popisek: String, kde: Vector2) -> void: najeto = [m, popisek, kde])
	await snimek("start")
	for id in KAM:
		var bod: Vector2 = o.kamera.unproject_position(KAM[id])
		await najed(bod)
		over("najetí na %s: %s" % [id, najeto[1]], najeto[0] == id and najeto[1] == Mista.SEZNAM[id].popisek and Input.get_current_cursor_shape() == Input.CURSOR_POINTING_HAND, najeto)
		await snimek("najeto-" + id)
		doslo.clear()
		vybrano.clear()
		await klik(bod)
		await _dojdi()
		over("klik na %s ho tam dovede" % id, vybrano == [id] and doslo == [id] and o.kde == id, [vybrano, doslo, o.kde])
		await najed(Vector2(960, 200))
		if Mista.SEZNAM[id].has("kotva"): await cekej(60)
		await snimek("u-" + id)
	var podlaha: Vector2 = o.kamera.unproject_position(Vector3(4.6, 0, -2.4))
	await najed(podlaha)
	over("podlaha nic nezvýrazní", najeto[0] == &"" and Input.get_current_cursor_shape() == Input.CURSOR_ARROW, najeto)
	doslo.clear()
	await klik(podlaha)
	await cekej(14)
	await snimek("znacka")
	await _dojdi()
	over("klik na podlahu ho dovede na místo", doslo == [&""] and s.hrac.position.distance_to(Vector3(4.6, 0, -2.4)) < 0.05, s.hrac.position)
	var stal: Vector3 = s.hrac.position
	await najed(Vector2(608, 1008))
	await klik(Vector2(608, 1008))
	await cekej(20)
	over("klik do rozhraní světem neprojde", s.hrac.position == stal and najeto[0] == &"", s.hrac.position)
	var kamera: Vector3 = o.kamera.position
	var stred := Vector2(960, 540)
	await tah(stred, Vector2(14, 0), 10)
	await klik(stred, MOUSE_BUTTON_WHEEL_UP)
	await cekej(60)
	over("pravé tlačítko a kolečko hýbou jen kamerou", s.hrac.position == stal and o.kamera.position.distance_to(kamera) > 0.2, s.hrac.position)
	posli_klavesu(KEY_LEFT, true)
	await cekej(40)
	posli_klavesu(KEY_LEFT, false)
	await cekej(30)
	over("šipka doleva ho posune doleva", s.hrac.position.x < stal.x - 0.3, s.hrac.position)
	stal = s.hrac.position
	o.povoleno = false
	await najed(o.kamera.unproject_position(KAM[&"lednice"]))
	await klik(o.kamera.unproject_position(KAM[&"lednice"]))
	posli_klavesu(KEY_W, true)
	await cekej(20)
	posli_klavesu(KEY_W, false)
	over("vypnuté ovládání nebere myš ani klávesy", s.hrac.position == stal and najeto[0] == &"", s.hrac.position)
	konec()


func _dojdi() -> void:
	var konec := Time.get_ticks_msec() + 20000
	while doslo.is_empty() and Time.get_ticks_msec() < konec: await process_frame


## Kamera se po pohybu myši chvíli usazuje a zvýraznění čeká na ni.
func najed(kam: Vector2) -> void:
	await mys(kam)
	await cekej(17)
