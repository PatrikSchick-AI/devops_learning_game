extends "res://nastroje/vstupy.gd"
## Projde první večer a noc skutečnými vstupy: Karel, lednice, počítač, výpadek, ráno, uložení.
## Spuštění: nastroje/zkus.sh nastroje/zkouska_hry [složka na snímky]


func zkouska() -> void:
	do_prvni_chyby = true
	await spust()
	await _zacatek()
	await _karel()
	await _lednice()
	await _pocitac()
	await _noc()
	await _ulozeni()
	konec()


func _zacatek() -> void:
	over("postava sedí u počítače", ovladani.kde == &"pocitac")
	over("Karel stojí v otevřených dveřích", karel.visible and hra.kde_je_karel() == &"dvere")
	await cekej(60)
	await snimek("01-zacatek")
	var pred := hra.cas
	await cekej(60)
	over("čas běží", hra.cas > pred)
	await klavesa(KEY_SPACE)
	pred = hra.cas
	await cekej(30)
	over("mezerník zastaví čas", is_equal_approx(hra.cas, pred))
	await klavesa(KEY_SPACE)


func _karel() -> void:
	await klavesa(KEY_E)
	over("E začne rozhovor", rezie.rezim == R.ROZHOVOR)
	over("Karel nabízí tři odpovědi", await odklepej(je_voleb.bind(3)), rezie._volby.size())
	await snimek("02-volby")
	var pred := hra.penize
	await klavesa(KEY_1)
	over("odpověď za peníze přinese zálohu", hra.penize == pred + 1500 and hra.volba == "penize", hra.penize)
	over("rozhovor skončí", await odklepej(po_rozhovoru))
	over("Karel odejde a zavře", await az(func() -> bool: return not karel.visible and is_zero_approx(rezie._dvere)))
	await snimek("03-po-karlovi")


func _lednice() -> void:
	var pred := hra.hlad
	await klik_svet(Vector3(0.73, 0.9, -4.4))
	over("klik na lednici postavu zvedne a dovede", await az(func() -> bool: return ovladani.kde == &"lednice"), ovladani.kde)
	await cekej(20)
	await snimek("04-lednice")
	over("lednice nabídne, co se dá sníst", hud.get("_nabidka").otevreno)
	await klavesa(KEY_1)
	await cekej(30)
	await snimek("05-ji")
	over("jídlo zasytí", await az(func() -> bool: return v_byte() and hra.hlad > pred + 20.0), hra.hlad)
	await klik_svet(Vector3(4.2, 0, -2.3))
	over("klik na podlahu postavu dovede", await az(func() -> bool: return hrac.global_position.distance_to(Vector3(4.2, 0, -2.3)) < 0.3), hrac.global_position)
	var odkud: Vector3 = hrac.global_position
	posli_klavesu(KEY_W, true)
	await cekej(40)
	posli_klavesu(KEY_W, false)
	over("W postavu vede od kamery", hrac.global_position.z < odkud.z - 0.1, hrac.global_position)


func _pocitac() -> void:
	await klik_svet(Vector3(3.98, 1.05, -4.5))
	over("klik na počítač postavu posadí", await az(func() -> bool: return ovladani.kde == &"pocitac"))
	await cekej(15)
	await snimek("06-nabidka-pocitace")
	await klavesa(KEY_1)
	over("otevře se terminálová hra", await az(func() -> bool: return pocitac.je_otevreny))
	await cekej(60)
	await snimek("07-pocitac")
	var cas := hra.cas
	await most.zeptej_se({"co": "start"})
	await cekej(20)
	await napis("ls")
	await klavesa(KEY_ENTER)
	over("příkaz z klávesnice dojde na server", await az(func() -> bool: return "ls" in most.stav.terminal.historie), most.stav.terminal.historie)
	over("písmena z terminálu nedojdou do bytu", rezie.rezim == R.POCITAC and hud.get("_panel").cislo == 0)
	over("mise je dohraná", await dohraj_misi(), most.stav.mise.faze)
	await cekej(30)
	await snimek("08-mise-hotova")
	over("mise se propíše do života", hra.mise.size() == 1 and hra.cas > cas + 30.0, [hra.mise, hra.cas - cas])
	for i in 4:
		if not pocitac.je_otevreny: break
		await klavesa(KEY_ESCAPE)
		await cekej(10)
	over("Esc vrátí postavu do bytu", await az(v_byte) and hud.visible)
	await cekej(90)  # kamera se vrací od monitoru, do té doby by klik mířil jinam


func _noc() -> void:
	# Stejný večer bez výpadku, jen v pravidlech, pro srovnání energie po ránu.
	var klidna := Hra.nacti(hra.uloz())
	klidna.spat({})
	await klik_svet(Vector3(1.4, 0.72, -1.7))
	over("postava si lehne", await az(func() -> bool: return ovladani.kde == &"postel"))
	await cekej(15)
	await snimek("09-postel")
	over("klik na postel sám spát nejde", v_byte())
	await klavesa(KEY_1)
	over("noc začne", await az(func() -> bool: return rezie.rezim == R.NOC))
	over("výpadek postavu vzbudí", await az(func() -> bool: return hud.get("_budik").zvoni, 40.0))
	await cekej(30)
	await snimek("10-budik")
	await klavesa(KEY_E)
	over("postava jde k počítači", await az(func() -> bool: return ovladani.kde == &"pocitac"))
	await cekej(120)
	await snimek("11-zasah")
	over("ráno přijde report", await az(func() -> bool: return hud.get("_report").otevreno, 90.0))
	await cekej(60)
	await snimek("12-report")
	await klavesa(KEY_E)
	over("den začne na nohou", await az(v_byte) and ovladani.kde == &"")
	over("je úterý ráno", hra.den() == 2 and hra.minuty() < 11 * 60, hra.hodiny())
	over("po výpadku je míň energie než po klidné noci", hra.energie < klidna.energie - 15.0, [hra.energie, klidna.energie])
	await cekej(60)
	await snimek("13-rano")


func _ulozeni() -> void:
	h.call("uloz")
	var pred := hra.uloz()
	var mise: Dictionary = most.stav.mise
	h.queue_free()
	await cekej(5)
	await spust()
	rezie.rychlost = 0
	await az(func() -> bool: return not most.stav.is_empty())
	over("byt pokračuje tam, kde skončil", hra.den() == 2 and hra.penize == pred.penize and absf(hra.cas - pred.cas) < 3.0, [hra.hodiny(), hra.penize])
	over("terminálová hra taky", most.stav.mise.id == mise.id and most.stav.mise.faze == mise.faze, most.stav.mise.id)
