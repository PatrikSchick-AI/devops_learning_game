extends "res://nastroje/vstupy.gd"
## Každý děj má svůj zvuk a ozve se ve správnou chvíli. Hru vedou skutečné vstupy, poslouchá se, co opravdu zahraje.
## Spuštění: XDG_DATA_HOME=$(mktemp -d) godot --headless --path godot -s res://nastroje/zkouska_zvuku.gd

var zvuk: Zvuk
## Co zaznělo a kdy, čas ve vteřinách od začátku zkoušky.
var zaznelo: Array[Array] = []
var cas := 0.0
## Zvuky, které se rozehrály, a jak nahlas (dB) bylo do dvou vteřin na společné sběrnici Zvuky. Na konci tu musí být všechny.
var slyset: Dictionary[StringName, float] = {}
var _dest_na_gauci := 0.0


func zkouska() -> void:
	do_prvni_chyby = true
	await spust()
	_poslouchej()
	await _rozhovor()
	await _jidlo_a_kafe()
	await _nabytek_a_svetlo()
	await _terminal()
	await _noc()
	await _u_dveri()
	await _zakazka()
	await _terminal_po_zaklepani()
	await _otevre_hned()
	await _usne_po_zaklepani()
	await _kuryr_pri_cinnosti()
	await _davka()
	var chybi := Zvuk.DEJE.keys().filter(func(j: StringName) -> bool: return j not in slyset)
	over("zazněly všechny zvuky", chybi.is_empty(), chybi)
	over("a sběrnice zvuků přitom nemlčela", slyset.values().all(func(db: float) -> bool: return db > -45.0), slyset)
	await _nastaveni()
	konec()


func _poslouchej() -> void:
	zvuk = h.get("zvuk")
	var sbernice := AudioServer.get_bus_index(&"Zvuky")
	process_frame.connect(func() -> void:
		cas += root.get_process_delta_time()
		var db := maxf(AudioServer.get_bus_peak_volume_left_db(sbernice, 0), AudioServer.get_bus_peak_volume_right_db(sbernice, 0))
		for i in range(zaznelo.size() - 1, -1, -1):
			if zaznelo[i][1] < cas - 2.0: break
			slyset[zaznelo[i][0]] = maxf(slyset[zaznelo[i][0]], db))
	poslouchej(zvuk, func(jmeno: StringName) -> void:
		zaznelo.append([jmeno, cas])
		slyset.get_or_add(jmeno, -200.0))


## Zazněl zvuk od chvíle `od`? Vrátí, za jak dlouho, nebo -1.
func po(jmeno: StringName, od: float) -> float:
	for z in zaznelo:
		if z[0] == jmeno and z[1] >= od: return z[1] - od
	return -1.0


func kolikrat(jmeno: StringName, od: float) -> int:
	return zaznelo.filter(func(z: Array) -> bool: return z[0] == jmeno and z[1] >= od).size()


func ozve_se(co: String, jmeno: StringName, od: float, do := 0.2) -> void:
	await az(func() -> bool: return po(jmeno, od) >= 0.0, do + 0.1)
	var za := po(jmeno, od)
	over("%s: %s" % [co, jmeno], za >= 0.0 and za <= do, za)


## Jak nahlas je slyšet jedna vrstva prostředí, 0 když nehraje.
func prostredi(jmeno: StringName) -> float:
	var p := zvuk._prostredi[jmeno]
	return p.volume_linear if p.playing else 0.0


func hraje_smycka(jmeno: StringName) -> bool:
	return zvuk._smycky[jmeno].playing


# ---------------------------------------------------------------- části hry

func _rozhovor() -> void:
	over("hudba začne sama", await az(func() -> bool: return zvuk.hudba._prehravace.any(func(p: AudioStreamPlayer) -> bool: return p.playing), 5.0))
	await create_timer(3.0).timeout
	var nahlas := zvuk.hudba._sila
	await klavesa(KEY_E)
	await create_timer(2.0).timeout
	over("v rozhovoru se hudba ztlumí", rezie.rezim == R.ROZHOVOR and zvuk.hudba._sila < nahlas * 0.4, [nahlas, zvuk.hudba._sila])
	await odklepej(je_voleb.bind(3))
	await klavesa(KEY_1)
	await odklepej(po_rozhovoru)
	var od := cas
	over("Karel odejde", await az(func() -> bool: return not karel.visible))
	over("Karel je slyšet, jak jde", kolikrat(&"krok_karel", od) in [3, 4, 5], kolikrat(&"krok_karel", od))
	await ozve_se("zavřou se za ním dveře", &"dvere_zavrit", cas - 0.1)
	await create_timer(2.0).timeout
	over("po rozhovoru se hudba vrátí", is_equal_approx(zvuk.hudba._sila, nahlas), [nahlas, zvuk.hudba._sila])


func _jidlo_a_kafe() -> void:
	var od := cas
	await klik_svet(Vector3(0.73, 0.9, -4.4))
	await ozve_se("vstává od stolu", &"zidle_vstat", od, 0.3)
	await az(func() -> bool: return ovladani.kde == &"lednice")
	var kroku := kolikrat(&"krok", od) + kolikrat(&"krok_koberec", od)
	over("cesta k lednici je slyšet po krocích", kroku in [4, 5, 6, 7, 8], kroku)
	await cekej(20)
	var ticho := cas
	await create_timer(1.0).timeout
	over("kdo stojí, nedupe", kolikrat(&"krok", ticho) == 0)
	od = cas
	await klavesa(KEY_1)
	await ozve_se("sáhne do lednice", &"lednice", od)
	await ozve_se("a jí", &"jidlo", od)
	await az(v_byte)
	for id: StringName in [&"varit", &"kafe"]:
		await dojdi(&"sporak")
		od = cas
		await vyber(&"sporak", id)
		await ozve_se("u sporáku", &"vareni" if id == &"varit" else &"kafe", od)
		await az(v_byte)


func _nabytek_a_svetlo() -> void:
	var od := cas
	ovladani.jdi_k(&"gauc")
	await az(func() -> bool: return ovladani._stav == Ovladani.Stav.SEDA)
	await ozve_se("sedá na gauč", &"gauc_sednout", cas - 0.05)
	over("po koberci se jde tiše", kolikrat(&"krok_koberec", od) > 0 and kolikrat(&"krok", od) > 0, [kolikrat(&"krok_koberec", od), kolikrat(&"krok", od)])
	await az(func() -> bool: return ovladani.kde == &"gauc")
	await az(v_byte)
	await create_timer(1.0).timeout
	_dest_na_gauci = prostredi(&"dest")
	od = cas
	ovladani.jdi_k(&"lampicka")
	await ozve_se("vstává z gauče", &"gauc_vstat", od)
	await az(func() -> bool: return ovladani.kde == &"lampicka")
	await ozve_se("cvakne lampička", &"lampicka", cas - 0.05)


func _k_pocitaci() -> void:
	ovladani.jdi_k(&"pocitac")
	await az(func() -> bool: return ovladani._stav == Ovladani.Stav.SEDA)
	await ozve_se("sedá k počítači", &"zidle_sednout", cas - 0.05)
	await az(func() -> bool: return ovladani.kde == &"pocitac")
	await cekej(15)


## Projde první lekci kurzu. Ten má vlastní svět a hotové kroky hlásí jinudy než mise.
func _kurz() -> void:
	await klavesa(KEY_F2)
	await az(func() -> bool: return not pocitac._stav_kurzu.is_empty())
	(pocitac._kurz.find_children("*", "Button", true, false).filter(func(b: Button) -> bool: return b.text == "Začít")[0] as Button).pressed.emit()
	await az(pocitac._v_lekci)
	await create_timer(1.5).timeout
	var zacatek := cas
	for radek: String in ["cat poznamky.txt", "ssh deploy@203.0.113.11", "yes", "vlak-mlha-42", "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub", "exit", "cat ~/.ssh/known_hosts", "ssh deploy@203.0.113.11", "vlak-mlha-42",
			"exit", "ssh deploy@203.0.113.12", "yes", "pes-okno-17", "exit"]:
		var od := cas
		var hotovo: int = pocitac._kurz._poradi(pocitac._stav_kurzu)
		await napis(radek)
		over("v kurzu cvakají klávesy", kolikrat(&"klavesa", od) > 0)
		var pred := pocitac._stav_kurzu
		var odeslano := cas
		await klavesa(KEY_ENTER)
		await az(func() -> bool: return not is_same(pocitac._stav_kurzu, pred))
		if pocitac._kurz._poradi(pocitac._stav_kurzu) > hotovo: await ozve_se("krok kurzu je hotový", &"krok_splnen", odeslano, Zvuk.ODSTUP_ZNELEK + 0.2)
		await create_timer(0.7).timeout
		over("a zazní jednou", kolikrat(&"krok_splnen", od) == pocitac._kurz._poradi(pocitac._stav_kurzu) - hotovo, zaznelo.slice(-4))
		if pocitac._stav_kurzu.hotova: over("hotová lekce zní jako splněná mise, ještě před krokem", po(&"mise_splnena", odeslano) >= 0.0 and po(&"mise_splnena", odeslano) < po(&"krok_splnen", odeslano), zaznelo.slice(-4))
	over("první lekce je hotová a zazněla jednou", pocitac._stav_kurzu.hotova and kolikrat(&"mise_splnena", zacatek) == 1, pocitac._stav_kurzu.krok)
	await create_timer(1.5).timeout
	# Tři kroky rychleji, než zní jedna znělka: první zazní hned a další dva spolu, chvilku po posledním.
	pocitac._kurz.dotaz.emit({"co": "lekce", "id": pocitac._stav_kurzu.ted.id})
	await az(func() -> bool: return not pocitac._stav_kurzu.hotova)
	var od := cas
	var naposled := 0.0
	for i in 3:
		pocitac._kurz_terminal._nastav_vstup(["cat poznamky.txt", "ssh deploy@203.0.113.11", "yes"][i])
		await klavesa(KEY_ENTER)
		await az(func() -> bool: return pocitac._kurz._poradi(pocitac._stav_kurzu) == i + 1, 5.0)
		naposled = cas
	over("kroky jsou hotové rychle po sobě", naposled - od < Zvuk.ODSTUP_ZNELEK, naposled - od)
	await create_timer(2.0).timeout
	var znelky := zaznelo.filter(func(z: Array) -> bool: return z[0] == &"krok_splnen" and z[1] >= od)
	over("první zazní hned a po posledním jedna za oba", znelky.size() == 2 and znelky[0][1] - od < 0.3 and znelky[1][1] >= naposled and znelky[1][1] - naposled <= Zvuk.ODSTUP_ZNELEK, [od, naposled, znelky])


## Dodělá zakázku, na kterou si Karel nechal ještě den. Každé sezení je jeden krok úkolu.
func _zakazka() -> void:
	await _k_pocitaci()
	var kroku: int = hra.Obsah.ZAKAZKY[hra.zakazka.id].kroky.size()
	var zacatek := cas
	for i in kroku:
		hra.energie = 80.0
		var hotovo: int = hra.zakazka.hotovo
		var od := cas
		# Při prvním sezení Karel za dveřmi čeká dál. Posledním dostane, pro co přišel, a jde pryč.
		if i in [0, kroku - 1]: await _zaklepe("karel_po_terminu")
		await vyber(&"pocitac", &"prace")
		await az(v_byte)
		var potom := cas
		await ozve_se("krok zakázky je hotový", &"krok_splnen", potom - 0.05, 1.5)
		if i == 0: over("kdo při práci čeká za dveřmi, ten zazvoní", hra.kde_je_karel() == &"klepe" and kolikrat(&"zvonek", od) == 1, zaznelo.slice(-6))
		if i == kroku - 1: over("kdo se odevzdání dočkal, ten už nezvoní", hra.kde_je_karel() == &"pryc" and kolikrat(&"zvonek", od) == 0, zaznelo.slice(-6))
		over("a ne dřív, než práce skončí", po(&"krok_splnen", od) >= potom - od - 0.05 and hra.zakazka.get("hotovo", 0) != hotovo, po(&"krok_splnen", od))
		await create_timer(1.5).timeout
		if i < kroku - 1: await klavesa(KEY_1)
		await cekej(15)
	over("zakázka je odevzdaná", hra.zakazka.is_empty() and hra.hotove[-1].povedlo_se, hra.hotove)
	over("a zní jako splněná mise", kolikrat(&"mise_splnena", zacatek) == 1, kolikrat(&"mise_splnena", zacatek))


func _terminal() -> void:
	await _k_pocitaci()
	var nahlas := zvuk.hudba._sila
	var huci := prostredi(&"pocitac")
	await klavesa(KEY_1)
	await az(func() -> bool: return pocitac.je_otevreny)
	await most.zeptej_se({"co": "start"})
	await create_timer(1.5).timeout
	over("u počítače hraje hudba tišeji", zvuk.hudba._sila < nahlas * 0.6, [nahlas, zvuk.hudba._sila])
	over("a počítač hučí víc", huci > 0.05 and prostredi(&"pocitac") > huci * 2.0, [huci, prostredi(&"pocitac")])
	over("vedle okna je déšť slyšet víc než na gauči", prostredi(&"dest") > _dest_na_gauci * 1.1 and _dest_na_gauci > 0.3, [_dest_na_gauci, prostredi(&"dest")])
	var od := cas
	for z in "ls":
		await klavesa(OS.find_keycode_from_string(z.to_upper()), z)
		await create_timer(0.12).timeout
	over("každé písmeno v terminálu cvakne", kolikrat(&"klavesa", od) == 2, kolikrat(&"klavesa", od))
	od = cas
	for i in 10:
		var drzi := InputEventKey.new()
		drzi.keycode = KEY_BACKSPACE
		drzi.pressed = true
		drzi.echo = i > 0
		Input.parse_input_event(drzi)
		await cekej(5)
	over("držená klávesa cvakne jen jednou", kolikrat(&"klavesa", od) == 1, kolikrat(&"klavesa", od))
	await napis("ls")
	over("postava k tomu nepíše podruhé", not hraje_smycka(&"psani"))
	od = cas
	await klavesa(KEY_M, "m")
	over("M je v terminálu písmeno, zvuk nevypne", not zvuk.nastaveni.vypnuto)
	await klavesa(KEY_BACKSPACE)
	await klavesa(KEY_ENTER)
	hra._naplanuj({"cas": hra.cas + 5.0, "co": "donaska"})
	over("mise je dohraná", await dohraj_misi(), most.stav.mise.faze)
	over("kurýr je slyšet i od terminálu", kolikrat(&"zvonek", od) == 1 and rezie.rezim == R.POCITAC, zaznelo.slice(-6))
	await ozve_se("splněný krok", &"krok_splnen", od, 4.0)
	await ozve_se("splněná mise", &"mise_splnena", od, 6.0)
	await _kurz()
	await od_pocitace()
	await cekej(90)


func _noc() -> void:
	ovladani.jdi_k(&"postel")
	await az(func() -> bool: return ovladani._stav == Ovladani.Stav.SEDA)
	await ozve_se("lehá si", &"postel_lehnout", cas - 0.05)
	await az(func() -> bool: return ovladani.kde == &"postel")
	await cekej(15)
	await klavesa(KEY_1)
	await create_timer(3.8).timeout
	over("ve spánku je hudba zticha a okolí tlumené", zvuk.hudba._prehravace.all(func(p: AudioStreamPlayer) -> bool: return not p.playing) and zvuk._perina == 1.0, [zvuk.hudba._sila, zvuk._perina])
	await az(func() -> bool: return hud.get("_budik").zvoni, 40.0)
	await ozve_se("výpadek vzbudí telefon", &"alarm", cas - 0.05)
	await create_timer(3.0).timeout
	over("telefon vyzvání, dokud ho nikdo nevezme", hraje_smycka(&"alarm"))
	var od := cas
	await klavesa(KEY_E)
	await cekej(2)
	over("pak hned zmlkne", not hraje_smycka(&"alarm"))
	await ozve_se("vstává z postele", &"postel_vstat", od, 1.0)
	await az(func() -> bool: return hraje_smycka(&"psani"), 30.0)
	over("u serveru je slyšet psaní", hraje_smycka(&"psani"))
	over("po výpadku hudba nehraje", zvuk.hudba._prehravace.all(func(p: AudioStreamPlayer) -> bool: return not p.playing))
	await az(func() -> bool: return hrac._pohyb != &"pise", 20.0)
	await cekej(3)
	over("s koncem opravy psaní přestane", not hraje_smycka(&"psani"))
	await az(func() -> bool: return hud.get("_report").otevreno, 90.0)
	await create_timer(1.0).timeout
	over("ráno začne denní hudba", String(zvuk.hudba._hraje).begins_with("den_") and zvuk.hudba._prehravace[zvuk.hudba._ted].playing, zvuk.hudba._hraje)
	await klavesa(KEY_E)
	await az(v_byte)
	await create_timer(3.0).timeout
	over("okolí je zase slyšet naplno", zvuk._perina == 0.0 and not AudioServer.is_bus_effect_enabled(AudioServer.get_bus_index(&"Prostredi"), 0))
	over("ráno je slyšet denní město", zvuk._prostredi[&"mesto_den"].volume_linear > 0.2 and zvuk._prostredi[&"mesto_noc"].volume_linear < 0.01)


## Karel přijde zítra a dovolá se. Pravidla dostanou jen čas, zbytek je hra.
func _u_dveri() -> void:
	hra.penize += 1000
	await dojdi(&"lednice")
	await vyber(&"lednice", &"nakup")
	await az(v_byte)
	await create_timer(1.0).timeout
	var od := cas
	hra.tik(46.0)
	await ozve_se("kurýr s nákupem zazvoní", &"zvonek", od)
	over("a neklepe", po(&"klepani", od) < 0.0)
	# Karlova zpráva a pak termín, na který si přijde osobně. Kurýrův zvonek se do toho nesmí počítat.
	await create_timer(1.0).timeout
	od = cas
	while hra.kde_je_karel() != &"klepe" and hra.den() < 4:
		hra.energie = 80.0
		hra.tik(5.0)
	over("Karel přijde na termín", hra.kde_je_karel() == &"klepe", hra.hodiny())
	await ozve_se("mezitím přišla zpráva do telefonu", &"zprava", od, 2.0)
	await ozve_se("Karel zaklepe", &"klepani", od)
	await ozve_se("a za chvíli zazvoní", &"zvonek", od, 2.0)
	over("nejdřív ale klepe", po(&"zvonek", od) - po(&"klepani", od) > 1.0, zaznelo.filter(func(z: Array) -> bool: return z[1] >= od - 5.0))
	await klavesa(KEY_E)
	await az(func() -> bool: return rezie._dvere > 0.0, 20.0)
	await ozve_se("dveře se otevřou", &"dvere_otevrit", cas - 0.1)
	await az(func() -> bool: return kolikrat(&"krok_karel", cas - 3.0) > 0, 6.0)
	over("a je slyšet, jak Karel vchází", kolikrat(&"krok_karel", cas - 3.0) > 0)
	await odklepej(je_voleb.bind(2))
	await klavesa(KEY_1)
	await odklepej(po_rozhovoru)
	await az(func() -> bool: return not karel.visible and is_zero_approx(rezie._dvere))


## Kurýr nečeká, až hráč dovaří nebo si odpočine. Zazvoní, jakmile na něj dojde čas na hodinách v bytě.
func _kuryr_pri_cinnosti() -> void:
	for v: Array in [[&"sporak", &"kafe", 8.0], [&"postel", &"zdrimnout", 45.0]]:
		hra.energie = 60.0
		await dojdi(v[0])
		var od := cas
		var prijede: float = hra.cas + v[2]
		hra._naplanuj({"cas": prijede, "co": "donaska"})
		await vyber(v[0], v[1])
		await az(func() -> bool: return kolikrat(&"zvonek", od) > 0, 10.0)
		over("kurýr zazvoní včas i při činnosti %s" % v[1], kolikrat(&"zvonek", od) == 1 and absf(rezie.cas - prijede) < 2.0, [prijede, rezie.cas, zaznelo.slice(-4)])
		await az(v_byte)
		await create_timer(1.5).timeout
		over("a po ní už ne", kolikrat(&"zvonek", od) == 1, zaznelo.slice(-4))


## Karel přijde ke dveřím kvůli záznamu z Obsah.NASLEDKY. Vrátí, kdy zaklepal.
func _zaklepe(kvuli: String) -> float:
	var od := cas
	hra.plan = [{"co": kvuli, "cas": hra.cas + 0.1, "kdyz": ""}]
	hra.tik(1.0)
	await ozve_se("Karel zaklepe", &"klepani", od)
	return od


## Terminál Karla nevyžene. Zazvoní, ať u něj hráč zůstane, nebo se hned vrátí.
func _terminal_po_zaklepani() -> void:
	for vrati_se: bool in [true, false]:
		var od := await _zaklepe("karel_podruhe")
		ovladani.jdi_k(&"pocitac")
		await az(func() -> bool: return pocitac.je_otevreny, 1.5)
		if vrati_se: await klavesa(KEY_ESCAPE)
		over("%s terminálu dřív, než by zazvonil" % ("hráč se vrátí od" if vrati_se else "hráč je u"), rezie.rezim == (R.BYT if vrati_se else R.POCITAC) and cas - od < Zvuk.KAREL_CEKA, cas - od)
		await ozve_se("Karel stejně zazvoní", &"zvonek", od, 2.0)
		await create_timer(2.0).timeout
		over("ale jen jednou", kolikrat(&"zvonek", od) == 1 and kolikrat(&"klepani", od) == 1, zaznelo.slice(-6))
		await od_pocitace()
		await cekej(90)
	hra.tik(100.0)
	over("Karel to vzdá", hra.kde_je_karel() == &"pryc")


## Kdo otevře hned po zaklepání, tomu už Karel nezvoní.
func _otevre_hned() -> void:
	await dojdi(&"dvere")
	var od := await _zaklepe("karel_podruhe")
	await klavesa(KEY_E)
	await az(func() -> bool: return rezie._dvere > 0.0, 5.0)
	over("dveře se otevřou dřív, než by zazvonil", cas - od < Zvuk.KAREL_CEKA, cas - od)
	await create_timer(2.5).timeout
	over("a zvonit už nebude", kolikrat(&"zvonek", od) == 0, zaznelo.slice(-6))
	await odklepej(je_voleb.bind(3))
	await klavesa(KEY_3)
	await odklepej(po_rozhovoru)
	await az(func() -> bool: return not karel.visible and is_zero_approx(rezie._dvere))


## Kdo si po zaklepání lehne, toho už Karel nebudí. A kdo v noci přišel i odešel, ten po ránu neklepe.
func _usne_po_zaklepani() -> void:
	hra.cas = floorf(hra.cas / Hra.DEN) * Hra.DEN + 22.0 * 60.0
	await dojdi(&"postel")
	var od := await _zaklepe("karel_podruhe")
	hra.plan = [{"co": "donaska", "cas": hra.cas + 120.0, "kdyz": ""}, {"co": "karel_podruhe", "cas": hra.cas + 300.0, "kdyz": ""}]
	var zasoby := hra.zasoby
	await vyber(&"postel", &"spat")
	over("hráč usne dřív, než by zazvonil", rezie.rezim == R.NOC and cas - od < Zvuk.KAREL_CEKA, cas - od)
	await create_timer(2.5).timeout
	most.udalosti.emit([{"type": "star", "id": "zkouska", "title": "zkouška", "star": "Samo"}] as Array)
	var usnul := cas
	over("a spí v klidu", kolikrat(&"zvonek", od) == 0 and hra.kde_je_karel() == &"pryc", zaznelo.slice(-4))
	var vstal := await az(func() -> bool:
		if Engine.get_process_frames() % 30 == 0 and (hud.get("_budik").zvoni or hud.get("_report").otevreno): klavesa(KEY_E)
		return v_byte(), 90.0)
	var rano := cas - usnul
	await ozve_se("hvězda ze serverů se ohlásí", &"mise_splnena", usnul, rano + 1.0)
	over("ale až ráno", po(&"mise_splnena", usnul) > rano - 0.1, [po(&"mise_splnena", usnul), rano])
	over("ráno se probudí", vstal and hra.plan.all(func(p: Dictionary) -> bool: return p.co != "karel_podruhe"), hra.plan)
	await create_timer(2.5).timeout
	over("kdo v noci odešel, po ránu neklepe", kolikrat(&"klepani", od) == 1, zaznelo.slice(-6))
	over("a noční kurýr nechá nákup, ale po ránu nezvoní", hra.zasoby > zasoby and kolikrat(&"zvonek", od) == 0, [zasoby, hra.zasoby, zaznelo.slice(-6)])


## Po činnosti přijde i deset oznámení naráz. Každý druh zazní jednou a znělky nezačnou všechny ve stejnou chvíli.
func _davka() -> void:
	await create_timer(1.5).timeout
	var od := cas
	for i in 5:
		for typ: StringName in [&"posta", &"zprava", &"uroven"]: rezie.ohlaseno.emit({"typ": typ, "text": "zkouška", "od": "zkouška"})
	await create_timer(2.5).timeout
	var znelky := zaznelo.filter(func(z: Array) -> bool: return z[1] >= od and z[0] in Zvuk.ZNELKY)
	over("z dávky zazní každý druh jednou, důležitější dřív", znelky.map(func(z: Array) -> StringName: return z[0]) == [&"krok_splnen", &"zprava", &"posta"], znelky)
	over("a začínají s odstupem", znelky.size() == 3 and znelky[1][1] - znelky[0][1] > 0.5 and znelky[2][1] - znelky[1][1] > 0.5, znelky)


# ---------------------------------------------------------------- hlasitosti

func hlasitost(sbernice: StringName) -> float:
	return AudioServer.get_bus_volume_linear(AudioServer.get_bus_index(sbernice))


func _nastaveni() -> void:
	await klavesa(KEY_ESCAPE)
	await cekej(5)
	await klavesa(KEY_3)
	await cekej(15)
	over("z pauzy se otevře nastavení zvuku", hud.upravuje_hlasitost())
	var stoji := hra.cas
	await snimek("hlasitost")
	for i in 4: await klavesa(KEY_LEFT)
	over("šipka ztiší jen hudbu", zvuk.nastaveni.hudba == 60 and zvuk.nastaveni.prostredi == 80 and is_equal_approx(hlasitost(&"Hudba"), 0.36), zvuk.nastaveni)
	await klavesa(KEY_DOWN)
	for i in 20: await klavesa(KEY_LEFT)
	over("prostředí jde ztišit až na nulu a zvuky zůstanou", zvuk.nastaveni.prostredi == 0 and hlasitost(&"Prostredi") == 0.0 and is_equal_approx(hlasitost(&"Zvuky"), 0.64), zvuk.nastaveni)
	var posuvnik: Control = hud.get("_hlasitost")._radky[2]
	var od := cas
	await klik(root.get_final_transform() * (posuvnik.get_global_rect().position + Vector2(hud.Hlasitost.DRAHA.y, 26)))
	over("myš nastaví zvuky naplno", zvuk.nastaveni.zvuky == 100 and hlasitost(&"Zvuky") == 1.0, zvuk.nastaveni)
	await ozve_se("a nová hlasitost se předvede", &"zprava", od, 0.7)
	od = cas + 0.001
	rezie.ohlaseno.emit({"typ": &"zprava", "text": "zkouška", "od": "zkouška"})
	await ozve_se("skutečná zpráva hned po ukázce se neztratí", &"zprava", od, 0.7)
	await klavesa(KEY_M)
	over("M vypne všechno", zvuk.nastaveni.vypnuto and AudioServer.is_bus_mute(0) and hud.get("_hlasitost")._nastaveni.vypnuto)
	await klavesa(KEY_M)
	over("a zase zapne", not AudioServer.is_bus_mute(0))
	var tlacitko: Control = hud.get("_hlasitost")._radky[3]
	await klik(root.get_final_transform() * tlacitko.get_global_rect().get_center())
	over("tlačítko taky", AudioServer.is_bus_mute(0))
	over("při nastavování čas stojí", is_equal_approx(hra.cas, stoji), [stoji, hra.cas])
	await klavesa(KEY_ESCAPE)
	await cekej(5)
	over("Esc okno zavře a hra jede dál", not hud.upravuje_hlasitost() and v_byte() and not hud.bere_klavesy())
	# Nový start hry: jiná scéna, čisté sběrnice.
	h.free()
	AudioServer.set_bus_mute(0, false)
	for s: StringName in [&"Hudba", &"Prostredi", &"Zvuky"]: AudioServer.set_bus_volume_linear(AudioServer.get_bus_index(s), 1.0)
	await spust()
	zvuk = h.get("zvuk")
	over("po restartu zůstane nastavení i vypnutí", zvuk.nastaveni == {"hudba": 60, "prostredi": 0, "zvuky": 100, "vypnuto": true} and AudioServer.is_bus_mute(0) and is_equal_approx(hlasitost(&"Hudba"), 0.36), zvuk.nastaveni)
	# Hra zavřená křížkem, když je okno s hlasitostí ještě otevřené.
	hud.hlasitost(zvuk.nastaveni)
	await klavesa(KEY_RIGHT)
	h.free()
	await spust()
	zvuk = h.get("zvuk")
	over("změna zůstane, i když hráč okno nezavřel", zvuk.nastaveni == {"hudba": 65, "prostredi": 0, "zvuky": 100, "vypnuto": false}, zvuk.nastaveni)
	# Na plném disku se uložení nepovede. Než hráč hru zavře, místo uvolní.
	DirAccess.make_dir_absolute(Zvuk.ULOZENO + ".nove")
	hud.hlasitost(zvuk.nastaveni)
	await klavesa(KEY_LEFT)
	await klavesa(KEY_ESCAPE)
	await cekej(5)
	DirAccess.remove_absolute(Zvuk.ULOZENO + ".nove")
	h.free()
	await spust()
	zvuk = h.get("zvuk")
	over("nepovedené uložení se při zavření hry zopakuje", zvuk.nastaveni.hudba == 60, zvuk.nastaveni)
	h.free()
	for obsah: String in ['{"hudba": "nahlas", "prostredi": 1e300, "zvuky": -5, "vypnuto": 1}', "nesmysl[[[", "[1, 2]", ""]:
		var f := FileAccess.open(Zvuk.ULOZENO, FileAccess.WRITE)
		f.store_string(obsah)
		f.close()
		await spust()
		zvuk = h.get("zvuk")
		var ceka := {"hudba": 80, "prostredi": 100, "zvuky": 0, "vypnuto": false} if "nahlas" in obsah else Zvuk.VYCHOZI
		over("poškozené nastavení hru nerozbije", zvuk.nastaveni == ceka, zvuk.nastaveni)
		h.free()
