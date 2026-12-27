extends "res://nastroje/vstupy.gd"
## Co první večer neukáže: Karel klepe a přijde z chodby, všechny činnosti v bytě, zdřímnutí a usnutí vyčerpáním.
## Spuštění: nastroje/zkus.sh zkouska_dalsi_den [složka na snímky]

const R := Rezie.Rezim

var hra: Hra
var rezie: Rezie
var hud: Node
var ovladani: Ovladani


func _initialize() -> void:
	do_prvni_chyby = true
	await spust()
	hra = h.get("hra")
	rezie = h.get("rezie")
	hud = h.get("hud")
	ovladani = h.get("ovladani")
	await _odmitni()
	await _cinnosti()
	await _klepe()
	await _vycerpani()
	konec()


func _v_byte() -> bool:
	return rezie.rezim == R.BYT


func _odmitni() -> void:
	await klavesa(KEY_E)
	await az(_dal.bind(3))
	await klavesa(KEY_3)
	over("odmítnutí platí", hra.volba == "odmitnout" and hra.zakazka.is_empty(), hra.volba)
	await az(_dal.bind(-1))
	over("mezerník navíc hru nezastaví", rezie.rychlost == 1, rezie.rychlost)
	over("Karel odejde", await az(func() -> bool: return not h.get("karel").visible))


func _dal(voleb: int) -> bool:
	if voleb < 0 and rezie.rezim != R.ROZHOVOR or voleb >= 0 and rezie._volby.size() == voleb: return true
	if Engine.get_process_frames() % 6 == 0: klavesa(KEY_SPACE)
	return false


## Ráno bez terminálu, pak každé místo a každá činnost, kterou nabídne.
func _cinnosti() -> void:
	ovladani.jdi_k(&"postel")
	await az(func() -> bool: return ovladani.kde == &"postel")
	await cekej(20)
	await klavesa(KEY_1)
	over("klidná noc proběhne bez buzení", await az(func() -> bool: return hra.den() == 2 and _v_byte(), 60.0) and not hud.get("_budik").zvoni)
	await snimek("d1-rano")
	for v: Array in [[&"sporak", &"kafe"], [&"sporak", &"varit"], [&"okno", &"okno"], [&"gauc", &"odpocinek"], [&"lednice", &"nakup"], [&"lampicka", &"lampy"], [&"postel", &"zdrimnout"]]:
		ovladani.jdi_k(v[0])
		over("dojde k místu %s" % v[0], await az(func() -> bool: return ovladani.kde == v[0]), ovladani.kde)
		await cekej(10)
		if hud.get("_nabidka").otevreno:
			var ids := hra.mozne_akce(v[0]).map(func(a: Dictionary) -> StringName: return a.id)
			await klavesa((KEY_1 + ids.find(v[1])) as Key)
		await cekej(50)
		await snimek("d2-%s" % v[1])
		over("činnost %s doběhne" % v[1], await az(_v_byte), rezie.rezim)
		over("nabídka po ní nezůstane", not hud.get("_nabidka").otevreno)


func _klepe() -> void:
	hra.tik(maxf(0.0, 1440.0 + 17 * 60 + 1 - hra.cas))
	over("odpoledne někdo klepe", hra.kde_je_karel() == &"klepe" and not h.get("karel").visible, [hra.hodiny(), hra.kde_je_karel()])
	await cekej(30)
	await snimek("d3-klepe")
	await klavesa(KEY_E)
	over("E dovede ke dveřím a otevře", await az(func() -> bool: return rezie.rezim == R.ROZHOVOR))
	await cekej(40)
	await snimek("d4-prichod")
	over("Karel přijde a mluví", await az(_dal.bind(2)), rezie._volby.size())
	await cekej(30)
	await snimek("d5-rozhovor")
	await klavesa(KEY_1)
	over("druhá odpověď zase něco mění", hra.zakazka.get("id", "") == "synovec", hra.zakazka)
	await az(_dal.bind(-1))
	over("Karel zase odejde", await az(func() -> bool: return not h.get("karel").visible and is_zero_approx(rezie._dvere)))


func _vycerpani() -> void:
	ovladani.jdi_na(Vector3(4.2, 0, -2.3))
	await az(func() -> bool: return ovladani.kde == &"" and h.get("hrac").global_position.distance_to(Vector3(4.2, 0, -2.3)) < 0.1)
	hra.energie = 0.02
	over("bez energie postava odpadne", await az(func() -> bool: return rezie.rezim == R.NOC), [rezie.rezim, hra.energie, hra.usina, hra.hodiny(), hud.bere_klavesy(), rezie.rychlost])
	await cekej(25)
	await snimek("d6-vycerpani")
	over("a zase se probudí", await az(func() -> bool: return _v_byte() and hra.energie > 20.0, 60.0), hra.energie)
	await cekej(40)
	await snimek("d7-probuzeni")
