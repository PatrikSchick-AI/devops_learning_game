extends "res://nastroje/vstupy.gd"
## Kamera, rozhraní a pauza skutečnými vstupy. Spuštění: nastroje/zkus.sh nastroje/zkouska_ovladani [složka na snímky]


func zkouska() -> void:
	await spust()
	var kam: Camera3D = h.get("kamera")
	await cekej(60)
	var t := kam.global_position
	await tah(Vector2(960, 540), Vector2(12, 0), 20)
	await cekej(60)
	over("tažení otočí kameru", kam.global_position.distance_to(t) > 0.2)
	await snimek("otoceno")
	for i in 5: await klik(Vector2(960, 540), MOUSE_BUTTON_WHEEL_UP)
	await cekej(60)
	over("kolečko přiblíží", kam.global_position.distance_to(t) > 0.6)
	await snimek("blizko")
	await klavesa(KEY_HOME)
	await cekej(120)
	over("Home vrátí pohled", kam.global_position.distance_to(t) < 0.03, kam.global_position.distance_to(t))
	for cislo in range(2, 9):
		await klavesa((KEY_0 + cislo) as Key)
		over("klávesa %d otevře okno" % cislo, await az(func() -> bool: return hud.get("_panel").cislo == cislo, 5.0))
		await cekej(25)
		await snimek("panel-%d" % cislo)
	await klavesa(KEY_ESCAPE)
	over("Esc okno zavře", hud.get("_panel").cislo == 0)
	await klavesa(KEY_ESCAPE)
	over("druhý Esc zavře nápovědu", not hud.get("_napoveda").otevreno)
	await klavesa(KEY_ESCAPE)
	await cekej(20)
	over("další Esc nabídne pauzu", hud.get("_nabidka").otevreno)
	var stoji: float = hra.cas
	await cekej(30)
	over("v pauze čas stojí", is_equal_approx(hra.cas, stoji))
	await snimek("pauza")
	await klavesa(KEY_1)
	await cekej(10)
	over("hrát dál pauzu zavře", not hud.get("_nabidka").otevreno and v_byte())
	await klavesa(KEY_H)
	await cekej(20)
	over("H schová rozhraní", not hud.visible)
	await snimek("bez_hud")
	await klavesa(KEY_H)
	await klik_svet(Vector3(0.34, 0.8, -3.2))
	over("lampička jde zhasnout", await az(func() -> bool: return is_zero_approx(h.get("lampy_sviti"))))
	await cekej(40)
	await snimek("tma")
	await _nova_hra()
	konec()


## Nová hra se ptá dvakrát a smaže obojí: život v bytě i servery.
func _nova_hra() -> void:
	await az(func() -> bool: return most.bezi)
	await most.zeptej_se({"co": "start"})
	await most.zeptej_se({"co": "radek", "text": "mkdir zbytek"})
	var pred := await most.zeptej_se({"co": "radek", "text": "ls"})
	over("v terminálu je co mazat", "zbytek" in JSON.stringify(pred), pred)
	hra.penize = 1
	h.call("uloz")
	await klavesa(KEY_ESCAPE)
	await cekej(10)
	await klavesa(KEY_2)
	await cekej(10)
	over("nová hra se ještě jednou zeptá", hra.penize == 1 and hud.get("_nabidka").otevreno)
	await rozmysli_se()
	var puvodni := h.get_instance_id()  # po klávese už tu stará scéna být nemusí
	await klavesa(KEY_2)
	over("nová hra se rozjede", await az(func() -> bool: return current_scene and current_scene.get_instance_id() != puvodni))
	h = current_scene
	zname()
	await cekej(40)
	over("peníze jsou zase na začátku", hra.penize > 1, hra.penize)
	over("servery taky naběhnou", await az(func() -> bool: return most.bezi))
	await most.zeptej_se({"co": "start"})
	var o := await most.zeptej_se({"co": "radek", "text": "ls"})
	over("po starých souborech nic nezbylo", o.ok and not "zbytek" in JSON.stringify(o), o)
