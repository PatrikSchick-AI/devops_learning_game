extends "res://nastroje/vstupy.gd"
## Projde první večer a noc skutečnými vstupy: Karel, lednice, počítač, výpadek, ráno, uložení.
## Spuštění: nastroje/zkus.sh zkouska_hry [složka na snímky]

const R := Rezie.Rezim

var hra: Hra
var rezie: Rezie
var hud: Node


func _initialize() -> void:
	do_prvni_chyby = true
	await spust()
	_zname()
	await _zacatek()
	await _karel()
	await _lednice()
	await _pocitac()
	await _noc()
	await _ulozeni()
	konec()


func _zname() -> void:
	hra = h.get("hra")
	rezie = h.get("rezie")
	hud = h.get("hud")


func _v_byte() -> bool:
	return rezie.rezim == R.BYT


func _zacatek() -> void:
	over("postava sedí u počítače", h.get("ovladani").kde == &"pocitac")
	over("Karel stojí v otevřených dveřích", h.get("karel").visible and hra.kde_je_karel() == &"dvere")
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
	over("Karel nabízí tři odpovědi", await az(_dalsi_veta.bind(3)), rezie._volby.size())
	await snimek("02-volby")
	var pred := hra.penize
	await klavesa(KEY_1)
	over("odpověď za peníze přinese zálohu", hra.penize == pred + 1500 and hra.volba == "penize", hra.penize)
	over("rozhovor skončí", await az(_dalsi_veta.bind(-1)))
	over("Karel odejde a zavře", await az(func() -> bool: return not h.get("karel").visible and is_zero_approx(rezie._dvere)))
	await snimek("03-po-karlovi")


## Odklikává věty, dokud není na výběr zadaný počet odpovědí. Záporný počet: dokud rozhovor neskončí.
func _dalsi_veta(voleb: int) -> bool:
	if voleb < 0 and rezie.rezim != R.ROZHOVOR or voleb >= 0 and rezie._volby.size() == voleb: return true
	if Engine.get_process_frames() % 6 == 0: klavesa(KEY_SPACE)
	return false


func _lednice() -> void:
	var pred := hra.hlad
	await klik_svet(Vector3(0.73, 0.9, -4.4))
	over("klik na lednici postavu zvedne a dovede", await az(func() -> bool: return h.get("ovladani").kde == &"lednice"), h.get("ovladani").kde)
	await cekej(20)
	await snimek("04-lednice")
	over("lednice nabídne, co se dá sníst", hud.get("_nabidka").otevreno)
	await klavesa(KEY_1)
	await cekej(30)
	await snimek("05-ji")
	over("jídlo zasytí", await az(func() -> bool: return _v_byte() and hra.hlad > pred + 20.0), hra.hlad)
	await klik_svet(Vector3(4.2, 0, -2.3))
	over("klik na podlahu postavu dovede", await az(func() -> bool: return h.get("hrac").global_position.distance_to(Vector3(4.2, 0, -2.3)) < 0.3), h.get("hrac").global_position)
	var odkud: Vector3 = h.get("hrac").global_position
	drz(KEY_W, true)
	await cekej(40)
	drz(KEY_W, false)
	over("W postavu vede od kamery", h.get("hrac").global_position.z < odkud.z - 0.1, h.get("hrac").global_position)


func _pocitac() -> void:
	var pocitac: Pocitac = h.get("pocitac")
	var most: Most = h.get("most")
	await klik_svet(Vector3(3.98, 1.05, -4.5))
	over("klik na počítač postavu posadí", await az(func() -> bool: return h.get("ovladani").kde == &"pocitac"))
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
	await _dohraj_misi(most)
	await cekej(30)
	await snimek("08-mise-hotova")
	over("mise se propíše do života", hra.mise.size() == 1 and hra.cas > cas + 30.0, [hra.mise, hra.cas - cas])
	for i in 4:
		if not pocitac.je_otevreny: break
		await klavesa(KEY_ESCAPE)
		await cekej(10)
	over("Esc vrátí postavu do bytu", await az(_v_byte) and hud.visible)
	await cekej(90)  # kamera se vrací od monitoru, do té doby by klik mířil jinam


## Řešení bere z pátého stupně nápovědy, tedy z toho, co vidí i hráč.
func _dohraj_misi(most: Most) -> void:
	for i in 60:
		var m: Dictionary = most.stav.mise
		if m.faze != "run": break
		if m.ted.stupen < 5:
			await most.zeptej_se({"co": "napoveda", "id": m.ted.id})
			continue
		for akce: Dictionary in m.ted.reseni:
			if akce.get("klavesy"): await most.zeptej_se({"co": "preruseni"})
			elif most.stav.terminal.otazka: await most.zeptej_se({"co": "odpoved", "text": akce.prikaz})
			else: await most.zeptej_se({"co": "radek", "text": akce.prikaz})
			if akce.get("soubor"):
				await most.zeptej_se({"co": "uloz_soubor", "text": akce.obsah})
				await most.zeptej_se({"co": "zavri_editor"})
			if most.stav.mise.faze != "run" or most.stav.mise.ted.id != m.ted.id: break
	over("mise je dohraná", most.stav.mise.faze == "done", most.stav.mise.faze)


func _noc() -> void:
	# Stejný večer bez výpadku, jen v pravidlech, pro srovnání energie po ránu.
	var klidna := Hra.nacti(hra.uloz())
	klidna.spat({})
	await klik_svet(Vector3(1.4, 0.72, -1.7))
	over("postava si lehne", await az(func() -> bool: return h.get("ovladani").kde == &"postel"))
	await cekej(15)
	await snimek("09-postel")
	over("klik na postel sám spát nejde", _v_byte())
	await klavesa(KEY_1)
	over("noc začne", await az(func() -> bool: return rezie.rezim == R.NOC))
	over("výpadek postavu vzbudí", await az(func() -> bool: return hud.get("_budik").zvoni, 40.0))
	await cekej(30)
	await snimek("10-budik")
	await klavesa(KEY_E)
	over("postava jde k počítači", await az(func() -> bool: return h.get("ovladani").kde == &"pocitac"))
	await cekej(120)
	await snimek("11-zasah")
	over("ráno přijde report", await az(func() -> bool: return hud.get("_report").otevreno, 90.0))
	await cekej(60)
	await snimek("12-report")
	await klavesa(KEY_E)
	over("den začne na nohou", await az(_v_byte) and h.get("ovladani").kde == &"")
	over("je úterý ráno", hra.den() == 2 and hra.minuty() < 11 * 60, hra.hodiny())
	over("po výpadku je míň energie než po klidné noci", hra.energie < klidna.energie - 15.0, [hra.energie, klidna.energie])
	await cekej(60)
	await snimek("13-rano")


func _ulozeni() -> void:
	h.call("uloz")
	var pred := hra.uloz()
	var mise: Dictionary = h.get("most").stav.mise
	h.queue_free()
	await cekej(5)
	await spust()
	_zname()
	rezie.rychlost = 0
	var most: Most = h.get("most")
	await az(func() -> bool: return not most.stav.is_empty())
	over("byt pokračuje tam, kde skončil", hra.den() == 2 and hra.penize == pred.penize and absf(hra.cas - pred.cas) < 3.0, [hra.hodiny(), hra.penize])
	over("terminálová hra taky", most.stav.mise.id == mise.id and most.stav.mise.faze == mise.faze, most.stav.mise.id)
