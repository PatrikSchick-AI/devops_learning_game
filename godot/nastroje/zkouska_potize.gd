extends "res://nastroje/vstupy.gd"
## Co hráč udělá v nevhodnou chvíli, co z každé odpovědi Karlovi vzejde druhý den a co když terminálová hra spadne nebo se zasekne. Skutečné klávesy a kliky, obraz nepotřebuje:
## XDG_DATA_HOME=$(mktemp -d) godot --headless --path godot -s res://nastroje/zkouska_potize.gd [-- <jméno jedné zkoušky>]


func zkouska() -> void:
	root.size = Vector2i(1920, 1080)
	var chci := OS.get_cmdline_user_args()
	for z: Callable in [tri_odpovedi, pauza_za_chuze, klik_vedle_nabidky, karel_cekal_az_do_noci, klepani_pri_zrychleni, rozmyslena_postel, vycerpani_za_chuze, vycerpani_na_miste, vycerpani_po_panelu,
			dvojklik_na_novou_hru, pozdni_spat, pad_po_misi, pad_mezi_ulozenimi, necitelny_byt, zavreni_v_noci,
			pad_pred_noci, zaseknuty_proces, dny_a_navrat_mise, nova_hra_po_padu, spat_z_terminalu, plny_disk]:
		if not chci.is_empty() and z.get_method() not in chci: continue
		await _cista_hra()
		await z.call()
	Engine.time_scale = 1.0
	konec()


## Každou odpověď odehraje do sedmi večer druhého dne, čas běží jako hráči při dvanáctinásobku.
func tri_odpovedi() -> void:
	var konce := []
	for odpoved in [1, 2, 3]:
		if odpoved > 1: await _cista_hra()
		var penize := hra.penize
		await _bez_karla(odpoved)
		var hned := [hra.penize - penize, hra.zakazka.get("termin", 0.0), hra.volba]
		await _jdi_spat()
		await _prospi()
		Engine.time_scale = 6.0
		var klepal: Array[int] = []  # pole, protože lambda vnější číslo jen zkopíruje
		await az(func() -> bool:
			if hra.kde_je_karel() == &"klepe" and klepal.is_empty(): klepal.append(int(hra.minuty() / 60.0))
			if rezie.rychlost < 3: hud._zmen_rychlost(3)
			return hra.den() == 2 and hra.minuty() >= 19 * 60 + 10, 900.0)
		konce.append([hned, klepal, hra.reputace, hra.zpravy.map(func(z: Dictionary) -> String: return z.text)])
	over("za peníze: záloha hned a druhý den v sedm stojí za dveřmi", konce[0][0] == [1500, 1440.0 + 19 * 60, "penize"] and konce[0][1] == [19], konce[0])
	over("za pizzu: nic hned, druhý den tě Karel doporučí", konce[1][0][0] == 0 and konce[1][0][2] == "pizza" and konce[1][1].is_empty() and konce[1][2] > 0 and "Říkal jsem o tobě" in "".join(konce[1][3]), konce[1])
	over("odmítnutí: žádná zakázka, druhý den horší pověst a Karel zpátky v pět", konce[2][0] == [0, 0.0, "odmitnout"] and konce[2][1] == [17] and konce[2][2] < 0, konce[2])


# ---------------------------------------------------------------- co hráč udělá v nevhodnou chvíli

func pauza_za_chuze() -> void:
	await _bez_karla()
	await klik_svet(Vector3(0.73, 0.9, -4.4))
	await az(func() -> bool: return ovladani.kde == &"" and hrac.global_position.distance_to(Mista.SEZNAM[&"lednice"].stoj) < 1.5)
	await klavesa(KEY_ESCAPE)
	await az(func() -> bool: return ovladani.kde == &"lednice")
	await cekej(5)
	over("pauza za chůze vydrží, i když postava dojde", &"konec" in _nabidka(), _nabidka())
	await klavesa(KEY_1)
	await cekej(5)
	over("po pauze lednice nabídne svoje", &"nakup" in _nabidka(), _nabidka())


func klik_vedle_nabidky() -> void:
	await _bez_karla()
	await _dojdi(&"lednice")
	await cekej(10)
	var odkud := hrac.global_position
	await klik_svet(Vector3(4.2, 0, -2.3))
	over("jeden klik vedle nabídku zavře a postava vyrazí", _nabidka().is_empty() and await az(func() -> bool: return odkud.distance_to(hrac.global_position) > 0.5, 5.0))


func karel_cekal_az_do_noci() -> void:
	await _prvni_mise()
	over("Karel celý večer čeká", karel.visible)
	await _jdi_spat()
	await az(func() -> bool: return hud.get("_budik").zvoni, 60.0)
	over("ve tři ráno už ve dveřích nestojí", not karel.visible and is_zero_approx(rezie._dvere))
	await _prospi()
	# Rozhovor začatý klikem nechá postavu „u Karla“, i když už odešel.
	await _dojdi(&"okno")
	ovladani.kde = &"karel"
	await cekej(3)
	over("bez Karla se s Karlem mluvit nenabízí", not hud.get("_znacky").ma_vyzvu())


func klepani_pri_zrychleni() -> void:
	await _bez_karla()
	hra.sviti = false
	hra.energie = 80.0; hra.hlad = 80.0
	hra.plan = []
	hra.cas = 1440.0 + 18 * 60 + 55
	ovladani.umisti(&"postel")
	hud._zmen_rychlost(3)
	await az(func() -> bool: return hra.kde_je_karel() == &"klepe")
	await create_timer(1.0).timeout
	await klavesa(KEY_E)
	over("i při dvanáctinásobku se dá Karlovi stihnout otevřít", await az(func() -> bool: return rezie.rezim == R.ROZHOVOR, 40.0))


func rozmyslena_postel() -> void:
	await _bez_karla()
	await _prvni_mise()
	pocitac.chce_spat.emit()
	await az(func() -> bool: return ovladani.get("_stav") == Ovladani.Stav.JDE)  # vstávání ze židle se přerušit nedá, chůze ano
	await cekej(20)
	posli_klavesu(KEY_D, true)
	await cekej(30)
	posli_klavesu(KEY_D, false)
	await cekej(60)
	await _dojdi(&"postel")
	await cekej(10)
	over("kdo si spánek cestou rozmyslel, toho se postel zase zeptá", rezie.rezim == R.BYT and &"spat" in _nabidka(), _nabidka())


func vycerpani_za_chuze() -> void:
	await _bez_karla()
	for klavesou: bool in [false, true]:
		await _dojdi(&"okno")
		if klavesou: posli_klavesu(KEY_D, true)
		else: ovladani.jdi_k(&"dvere")
		await az(func() -> bool: return hrac.global_position.distance_to(Mista.SEZNAM[&"okno"].stoj) > 0.6)
		hra.energie = 0.001
		await az(func() -> bool: return rezie.rezim == R.NOC)
		var kde_padl := hrac.global_position
		await create_timer(2.0).timeout
		over("vyčerpaný zůstane ležet, kde padl (%s)" % ("klávesy" if klavesou else "klik"), hrac.global_position.distance_to(kde_padl) < 0.05 and hrac.get("_pohyb") == &"lezi",
			[kde_padl, hrac.global_position, hrac.get("_pohyb")])
		posli_klavesu(KEY_D, false)
		await _prospi()


func vycerpani_na_miste() -> void:
	await _bez_karla()
	await _dojdi(&"lednice")
	await cekej(5)
	hra.energie = 0.001
	await klavesa(KEY_ESCAPE)
	await az(func() -> bool: return rezie.rezim == R.NOC)
	await create_timer(2.0).timeout
	over("kdo usne u lednice, ten u ní neusne ve stoje", ovladani.kde == &"lednice" and hrac.get("_pohyb") == &"lezi", [ovladani.kde, hrac.get("_pohyb")])
	await _prospi()


## Panel otevřený za chůze odloží činnost na místě až po svém zavření. Vyčerpání při ní noc nesmí pustit dvakrát.
func vycerpani_po_panelu() -> void:
	await _bez_karla()
	await _dojdi(&"lednice")
	await cekej(5)
	await klavesa(KEY_ESCAPE)
	hra.energie = 1.5
	ovladani.jdi_k(&"gauc")
	await cekej(20)
	await klavesa(KEY_2)
	await az(func() -> bool: return ovladani.kde == &"gauc", 40.0)
	await klavesa(KEY_ESCAPE)
	await az(func() -> bool: return rezie.rezim == R.NOC, 40.0)
	over("noc po vyčerpání na gauči nikdo nepřeruší", not await az(func() -> bool: return rezie.rezim not in [R.NOC, R.BYT], 3.0) and rezie.rezim == R.NOC, rezie.rezim)
	await _prospi()
	over("a ráno je druhý den", hra.den() == 2, hra.den())


func dvojklik_na_novou_hru() -> void:
	await _bez_karla()
	await most.zeptej_se({"co": "start"})  # ať mají i servery co schovat
	await _otevri_pauzu()
	var radek: Control = hud.get("_nabidka").get("_seznam").get_child(1)
	var kam := root.get_final_transform() * radek.get_global_rect().get_center()
	for i in 2: await klik(kam)
	await cekej(5)
	over("dvojklik na novou hru jen ukáže otázku", current_scene == h and h.is_inside_tree() and hra.zakazka.get("id", "") != "" and &"opravdu" in _nabidka(), _nabidka())
	for i in 2: await klavesa(KEY_2)
	await cekej(5)
	over("a dvakrát dvojka taky", current_scene == h and &"opravdu" in _nabidka(), _nabidka())
	await rozmysli_se()
	await klavesa(KEY_ESCAPE)
	await _otevri_pauzu()
	await klavesa(KEY_2)
	await klavesa(KEY_1)
	await cekej(5)
	over("ani zbrklé ne otázku neschová dřív, než ji hráč uvidí", &"opravdu" in _nabidka(), _nabidka())
	var stara := h.get_instance_id()
	await rozmysli_se()
	await klavesa(KEY_2)
	over("rozmyšlená odpověď novou hru založí", await az(func() -> bool: return current_scene != null and current_scene.get_instance_id() != stara))
	h = current_scene
	await cekej(20)
	zname()
	over("a předchozí postup zůstal vedle", FileAccess.file_exists("user://zivot.json.predchozi") and FileAccess.file_exists("user://production.json.predchozi"))


## Kdo napsal „spat“, vstal a mezitím začal něco jiného, toho pozdní odpověď serverů nesmí přerušit.
func pozdni_spat() -> void:
	await _bez_karla(3)
	await _prvni_mise()
	hra.plan = []
	hra.navsteva = {"rozhovor": "karel_synovec", "do": hra.cas + 300, "klepe": true}
	await _k_terminalu()
	OS.execute("kill", ["-STOP", str(most.get("_pid"))])
	await napis("spat")
	await klavesa(KEY_ENTER)
	await klavesa(KEY_ESCAPE)
	await az(v_byte)
	await klavesa(KEY_E)
	await az(func() -> bool: return rezie.rezim == R.ROZHOVOR and ovladani.jde_k(&"karel"), 30.0)
	OS.execute("kill", ["-CONT", str(most.get("_pid"))])
	await create_timer(3.0).timeout
	over("pozdní spat nepřeruší rozhovor", rezie.rezim == R.ROZHOVOR and not ovladani.jde_k(&"postel"), rezie.rezim)
	over("a rozhovor se rozběhne", await az(func() -> bool: return hud.get("_rozhovor").otevreno, 40.0))


## Tvrdý pád tu dělá odebrání scény bez uložení: na disku je přesně to, co tam bylo před ním.
func _spadni_a_spust(byt_na_disku: String) -> void:
	Engine.time_scale = 1.0
	h.queue_free()
	await cekej(3)
	var f := FileAccess.open("user://zivot.json", FileAccess.WRITE)
	f.store_string(byt_na_disku)
	f.close()
	await spust()
	await az(func() -> bool: return not most.stav.is_empty())
	Engine.time_scale = 3.0


func pad_po_misi() -> void:
	await _bez_karla()
	h.uloz()
	var pred := FileAccess.get_file_as_string("user://zivot.json")
	var penize := hra.penize
	await _prvni_mise()
	await cekej(3)
	over("odměna za misi je na disku hned", JSON.parse_string(FileAccess.get_file_as_string("user://zivot.json")).hra.mise == [most.stav.mise.nazev])
	await _spadni_a_spust(pred)
	await cekej(5)
	over("co byt nestihl uložit, to si po spuštění dožene u serverů", hra.mise == [most.stav.mise.nazev] and hra.penize == penize + 200, [hra.mise, hra.penize])
	await _spadni_a_spust(FileAccess.get_file_as_string("user://zivot.json"))
	await cekej(5)
	over("a podruhé už nic nepřidá", hra.penize == penize + 200, hra.penize)


func pad_mezi_ulozenimi() -> void:
	await _bez_karla()
	await _prvni_mise()
	h.uloz()
	var pred := FileAccess.get_file_as_string("user://zivot.json")
	await _jdi_spat()
	await az(func() -> bool: return int(most.stav.den) == 2)
	await _spadni_a_spust(pred)
	over("po pádu servery ráno mají a byt ne", int(most.stav.den) == 2 and hra.den() == 1, [most.stav.den, hra.den()])
	await _jdi_spat()
	await _prospi()
	over("noc se dospí a dny zase sedí", int(most.stav.den) == 2 and hra.den() == 2, [most.stav.den, hra.den()])


func necitelny_byt() -> void:
	await _bez_karla()
	await _prvni_mise()
	await _spadni_a_spust("{\"hra\": {\"verze\": 1, \"ca")
	var stranou := Array(DirAccess.get_files_at("user://")).filter(func(s: String) -> bool: return "zivot.json.necitelny-" in s)
	over("nečitelný byt zůstane vedle a hra řekne kde", stranou.size() == 1 and stranou[0] in texty(hud.get("_oznameni")), [stranou, texty(hud.get("_oznameni"))])
	over("hotové mise mu servery připomenou", hra.mise.size() == 1, hra.mise)
	DirAccess.remove_absolute("user://" + stranou[0])


func zavreni_v_noci() -> void:
	await _bez_karla()
	_plny(true)
	hra.tik(30.0)
	await _jdi_spat()
	await create_timer(1.0).timeout
	_zavri_okno()
	await cekej(5)
	over("otázka při zavření v noci je vidět nade tmou", hud.nabizi(&"bez_ulozeni") and hud.get("_nabidka").get_index() > hud.get("_tma").get_index() and hud.get("_nabidka").get_index() > hud.get("_budik").get_index(), _nabidka())
	await klavesa(KEY_2)
	over("Hrát dál ji zavře a noc běží", _nabidka().is_empty() and await az(func() -> bool: return hud.get("_budik").zvoni or v_byte(), 60.0))
	_zavri_okno()
	await cekej(5)
	over("další zavření se zeptá znovu, místo aby postup zahodilo", hud.nabizi(&"bez_ulozeni"), _nabidka())
	await klavesa(KEY_2)
	_plny(false)
	await _prospi()


# ---------------------------------------------------------------- terminálová hra vedle

func pad_pred_noci() -> void:
	await _bez_karla()
	await _prvni_mise()
	OS.kill(most.get("_pid"))
	await az(func() -> bool: return not most.bezi)
	await _jdi_spat()
	over("spadlý proces se před nocí nahodí a noc proběhne i na serverech", await az(func() -> bool: return hud.get("_budik").zvoni, 60.0))
	over("noc je hned uložená i v bytě", int(JSON.parse_string(FileAccess.get_file_as_string("user://zivot.json")).hra.cas / Hra.DEN) == 1)
	await _prospi()


func zaseknuty_proces() -> void:
	await _bez_karla()
	await _prvni_mise()
	OS.execute("kill", ["-STOP", str(most.get("_pid"))])
	await _jdi_spat()
	over("zaseknutý proces hru nezastaví navždy", await az(v_byte, 100.0 * Engine.time_scale) and hra.den() == 2)
	over("ráno hra řekne, že servery nikdo nehlídal", "nehlídal" in texty(hud.get("_oznameni")), texty(hud.get("_oznameni")))


func dny_a_navrat_mise() -> void:
	await _bez_karla()
	await _jdi_spat()
	await _prospi()
	hra.plan = []
	await _prvni_mise()
	over("po noci bez serverů ukazují servery stejný den jako byt", int(most.stav.den) == 2 and hra.den() == 2, [most.stav.den, hra.den()])
	await most.zeptej_se({"co": "dalsi"})
	await most.zeptej_se({"co": "start"})
	for den: int in [3, 4]:
		hra.cas = maxf(hra.cas, (den - 2) * Hra.DEN + 20 * 60)
		hra.energie = 40.0; hra.plan = []; hra.navsteva = {}
		await _jdi_spat()
		await _prospi()
		over("%d. noc projde na poprvé a dny sedí" % (den - 1), hra.den() == den and int(most.stav.den) == den, [hra.den(), most.stav.den, texty(hud.get("_oznameni"))])
		await most.zeptej_se({"co": "od_zacatku_mise"})
		await most.zeptej_se({"co": "start"})


func nova_hra_po_padu() -> void:
	await _bez_karla()
	await _prvni_mise()
	var cesta := OS.get_environment("PATH")
	OS.set_environment("PATH", "/nikde")
	OS.kill(most.get("_pid"))
	await az(func() -> bool: return not most.bezi)
	var penize := hra.penize
	await _zacni_znovu()
	await cekej(30)
	over("bez Node nová hra nic nesmaže a řekne proč", current_scene == h and hra.penize == penize and "nejde založit" in texty(hud.get("_oznameni")))
	OS.set_environment("PATH", cesta)
	var stara := h.get_instance_id()
	await _zacni_znovu()
	await az(func() -> bool: return current_scene != null and current_scene.get_instance_id() != stara)
	h = current_scene
	await cekej(20)
	zname()
	await az(func() -> bool: return not most.stav.is_empty())
	over("po pádu nová hra smaže byt i servery", hra.mise.is_empty() and most.stav.mise.faze == "intro" and int(most.stav.den) == 1, [hra.mise, most.stav.get("mise", {}).get("faze")])


func spat_z_terminalu() -> void:
	await _bez_karla()
	await _prvni_mise()
	await _k_terminalu()
	var den := int(most.stav.den)
	await napis("\"spat\"")
	await klavesa(KEY_ENTER)
	over("spat v uvozovkách pošle postavu do postele", await az(func() -> bool: return rezie.rezim == R.NOC, 40.0) and ovladani.kde == &"postel", [rezie.rezim, ovladani.kde])
	await _prospi()
	over("a noc proběhne v bytě i na serverech", int(most.stav.den) == den + 1 and hra.den() == den + 1, [most.stav.den, hra.den()])


func plny_disk() -> void:
	await _bez_karla()
	h.uloz()
	var na_disku := FileAccess.get_file_as_string("user://zivot.json")
	_plny(true)
	hra.tik(30.0)
	await _otevri_pauzu()
	await klavesa((KEY_1 + _nabidka().find(&"konec")) as Key)
	await cekej(5)
	over("co se neuložilo, to hra hned nezavře", &"bez_ulozeni" in _nabidka() and "nepodařilo uložit" in texty(hud), _nabidka())
	over("starý postup na disku zůstal", FileAccess.get_file_as_string("user://zivot.json") == na_disku)
	_plny(false)
	await klavesa(KEY_ESCAPE)
	over("a jakmile to jde, uloží se sám", await az(func() -> bool: return FileAccess.get_file_as_string("user://zivot.json") != na_disku, 20.0))


# ---------------------------------------------------------------- pomůcky

func _cista_hra() -> void:
	Engine.time_scale = 1.0
	if h:
		h.queue_free()
		await cekej(3)
	for soubor in ["zivot.json", "production.json"]: DirAccess.remove_absolute(ProjectSettings.globalize_path("user://" + soubor))
	await spust()
	await az(func() -> bool: return not most.stav.is_empty())
	Engine.time_scale = 3.0


## Do složky se zapsat nedá, takže uložení selže. Skutečně plný disk zkouší zkouska_disku.sh.
func _plny(ano: bool) -> void:
	if ano: DirAccess.make_dir_absolute("user://zivot.json.nove")
	else: DirAccess.remove_absolute("user://zivot.json.nove")


func _zavri_okno() -> void:
	root.propagate_notification(Node.NOTIFICATION_WM_CLOSE_REQUEST)


## Sedne k počítači a otevře terminál. Po první misi ho drží běžící hra.
func _k_terminalu() -> void:
	await _dojdi(&"pocitac")
	await cekej(5)
	if hud.get("_nabidka").otevreno: await klavesa((KEY_1 + _nabidka().find(&"terminal")) as Key)
	await az(func() -> bool: return pocitac.je_otevreny)
	await most.zeptej_se({"co": "preruseni"})


func _nabidka() -> Array:
	return hud.get("_nabidka").get("_ids") if hud.get("_nabidka").otevreno else []


func _dojdi(misto: StringName) -> void:
	ovladani.jdi_k(misto)
	await az(func() -> bool: return ovladani.kde == misto, 40.0)


## Odpoví Karlovi (1 peníze, 2 pizza, 3 ne) a počká, až odejde a zavře.
func _bez_karla(odpoved := 1) -> void:
	await klavesa(KEY_E)
	await az(func() -> bool: return rezie.rezim == R.ROZHOVOR)
	await odklepej(je_voleb.bind(3))
	await klavesa((KEY_0 + odpoved) as Key)
	await odklepej(v_byte)
	await az(func() -> bool: return not karel.visible and is_zero_approx(rezie._dvere))


func _prvni_mise() -> void:
	await most.zeptej_se({"co": "start"})
	await dohraj_misi()


func _jdi_spat() -> void:
	await _dojdi(&"postel")
	await cekej(5)
	await klavesa((KEY_1 + _nabidka().find(&"spat")) as Key)
	await az(func() -> bool: return rezie.rezim == R.NOC, 5.0)


## Zvedne telefon, zavře report a počká na ráno.
func _prospi() -> void:
	await az(func() -> bool:
		if hud.get("_budik").zvoni or hud.get("_report").otevreno: klavesa(KEY_E)
		return v_byte(), 120.0)
	await cekej(5)


## První Esc může jen zavřít nabídku místa, u kterého postava stojí.
func _otevri_pauzu() -> void:
	for i in 3:
		if &"znovu" in _nabidka(): break
		await klavesa(KEY_ESCAPE)
		await cekej(10)


func _zacni_znovu() -> void:
	await _otevri_pauzu()
	await klavesa(KEY_2)
	await rozmysli_se()
	await klavesa(KEY_2)
