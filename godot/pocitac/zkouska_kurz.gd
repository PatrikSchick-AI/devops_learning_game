extends "res://pocitac/zkouska_pocitac.gd"
## Projde celé jedno téma kurzu na počítači ve hře. Co napsat, vymýšlí hráč v test/kurz-3d.mjs jen z textů, které jsou na obrazovce,
## tady se to opravdu tiskne a kliká. TEMA=dns nastroje/zkus.sh pocitac/zkouska_kurz [složka na snímky]
## Bez TEMA jde o SSH a tak to pouští i vsechny.sh: SSH má dotazy, hesla, editor, tunel i obě okna, takže projde všechno, co obrazovka umí.
## Z ostatních témat se tam zkouší přehled a první krok každé lekce, celé je projde pravidlový test, web a TEMA při změně tématu.

var hrac: FileAccess
var hrac_pid := 0
var hrac_ctenar: Thread
var dotazy: Array[Dictionary] = []
var videne: Dictionary[String, bool] = {}
var jmeno_lekce := ""
var tema := OS.get_environment("TEMA") if OS.get_environment("TEMA") else "ssh"


func _initialize() -> void:
	await process_frame
	# Odkaz na dokumentaci nesmí při zkoušce otevřít skutečný prohlížeč.
	_prohlizec("exit 0")
	_spust()
	hlidac = Hlidac.new()
	root.add_child(hlidac)
	await _az(func() -> bool: return not most.stav.is_empty())
	p.otevri()
	await _klid()
	await _prehled()
	await _temata()
	if tema == "ssh":
		await _otevri_tema(tema)
		await _prvni_lekce()
		await _odkazy()
	else:
		await _otevri_tema(tema)
		await _klikni(_tlacitko("Začít"))
	await _cely_kurz()
	await _po_kurzu()
	most.queue_free()
	await most.tree_exited
	_uklid()
	konec()


func _uklid() -> void:
	for cesta: String in [soubor, soubor.replace(".json", "-kurz.json"), "user://bin/xdg-open", "user://otevreno.txt"]:
		if FileAccess.file_exists(cesta): DirAccess.remove_absolute(ProjectSettings.globalize_path(cesta))


# ---------------------------------------------------------------- přehled a první lekce

func _prehled() -> void:
	over("terminál v úvodu mise stojí vlevo", _vlevo_od(p._okna["terminal"], p._okna["mise"]))
	await snimek("01-uvod-mise")
	var hra := FileAccess.get_file_as_string(soubor)
	await _klikni(_tlacitko("Nejdřív se naučit SSH"))
	over("z úvodu mise se jde rovnou na SSH", p._stav_kurzu.tema == "ssh" and p._stav_kurzu.lekce.size() == 9)
	_zkontroluj_prehled()
	await snimek("02-prehled")
	_klavesa(KEY_ESCAPE)
	await _klid()
	over("Esc z přehledu vede na provoz", p.je_otevreny and p._zalozka == "provoz" and _pise_do_terminalu())
	for t: Dictionary in p._stav_kurzu.temata:
		_klavesa(KEY_F3)
		await _klid()
		var dovednosti: Array = p._okna["zalozka"].obsah.get_child(0)._data.dovednosti
		await _klikni(p._okna["zalozka"].obsah.get_child(0)._tlacitka[dovednosti.filter(func(d: Dictionary) -> bool: return d.kurz == t.id)[0].id])
		await _klikni(_tlacitko("Projít krok za krokem"))
		over("strom dovedností vede na téma %s" % t.nazev, p._zalozka == "kurz" and p._stav_kurzu.tema == t.id and _je_videt(t.nazev) and _tlacitko("Začít") != null)
	over("kurz se hry nedotkl", FileAccess.get_file_as_string(soubor) == hra)


func _zkontroluj_prehled() -> void:
	var s: Dictionary = p._stav_kurzu
	over("%s: přehled má název a všechny lekce" % s.nazev, _je_videt(s.nazev) and s.lekce.all(func(l: Dictionary) -> bool: return _je_videt(l.nazev) and _je_videt(l.popis)))
	over("%s: a celou dokumentaci" % s.nazev, not s.zdroje.is_empty() and s.zdroje.all(func(z: Dictionary) -> bool: return _tlacitko(z.nazev) != null))
	over("%s: přehled se neořezává %s" % [s.nazev, _orezane()], _orezane().is_empty())


## Výběr témat, přehled každého z nich a první krok každé lekce. Téma, které se pak projde celé, se tady přeskočí.
func _temata() -> void:
	await _klikni(_tlacitko("Výběr témat"))
	var temata: Array = p._stav_kurzu.temata
	over("ve výběru jsou všechna témata", p._stav_kurzu.tema == null and temata.all(func(t: Dictionary) -> bool: return _je_videt(t.nazev) and _je_videt(t.popis)))
	over("výběr se neořezává %s" % [_orezane()], _orezane().is_empty())
	await snimek("02-temata")
	for t: Dictionary in temata:
		if t.id == tema: continue
		await _otevri_tema(t.id)
		_zkontroluj_prehled()
		await snimek("02-prehled-%s" % t.id)
		for l: Dictionary in p._stav_kurzu.lekce:
			p._posli_kurz({"co": "lekce", "id": l.id})
			await _klid()
			over("%s: lekce se otevře" % l.nazev, p._v_lekci() and p._stav_kurzu.ted.id == l.id)
			await _zkontroluj_krok()
		await _klikni(_tlacitko("Přehled lekcí"))
		over("z lekce se jde zpátky na přehled téhož tématu", p._stav_kurzu.tema == t.id)
		await _klikni(_tlacitko("Výběr témat"))
	videne.clear()


func _otevri_tema(id: String) -> void:
	if p._stav_kurzu.tema: await _klikni(_tlacitko("Výběr témat"))
	await _klikni(_tlacitko_s("Otevřít téma " + p._stav_kurzu.temata.filter(func(t: Dictionary) -> bool: return t.id == id)[0].nazev))
	over("téma %s se otevře z výběru" % id, p._stav_kurzu.tema == id)


func _prvni_lekce() -> void:
	await _klikni(_tlacitko("Začít"))
	over("lekce má terminál vlevo a výklad vpravo", _vlevo_od(p._okna["kurz_terminal"], p._okna["kurz"]) and _pise_do_kurzu())
	await snimek("03-lekce-1-krok-1")
	await _napis("cat poznamky.txt")
	await _napis("ssh deploy@203.0.113.11")
	over("otisk se porovnává s poznámkami na stejné obrazovce", "yes/no" in p._kurz_terminal._vyzva.get_parsed_text())
	await snimek("04-otisk")
	await _napis("yes")
	await _pis("spatne")
	over("heslo při psaní není vidět", p._kurz_terminal._vstup.get_theme_color("font_color").a == 0.0 and "neukazuje" in p._kurz_terminal._rada.text)
	await snimek("05-heslo")
	# Lekce od začátku uprostřed psaní: rozepsané heslo se nesmí odkrýt v novém řádku.
	var poradi: int = p._kurz._poradi(p._stav_kurzu)
	await _klikni(_tlacitko("Od začátku"))
	await _klikni(_tlacitko("Zahodit a začít"))
	over("rozepsané heslo s dotazem zmizí", p._kurz_terminal._vstup.text == "" and p._kurz_terminal._vstup.get_theme_color("font_color").a == 1.0)
	await _napis("cat poznamky.txt")
	await _napis("ssh deploy@203.0.113.11")
	await _napis("yes")
	over("a lekce dojde zase k heslu", p._kurz._poradi(p._stav_kurzu) == poradi)
	await _pis("spatne")
	_klavesa(KEY_ENTER)
	await _klid()
	over("chybu vysvětlí kurz sám", _je_videt("Heslo účtu nesedělo") and _v_okne(p._kurz._rada))
	over("a heslo nezůstane v terminálu", "spatne" not in p._kurz_terminal._log.get_parsed_text())
	await snimek("06-spatne-heslo")
	await _napis("vlak-mlha-42")
	over("po správném hesle je hráč na serveru", p._stav_kurzu.terminal.server == "vps-01" and p._stav_kurzu.krok.id == "zdroj")
	over("psaní po přihlášení je zase vidět", p._kurz_terminal._vstup.get_theme_color("font_color").a == 1.0)

	# Rozdělaná lekce přežije vstání od počítače i nový proces.
	var hotovo: int = p._kurz._poradi(p._stav_kurzu)
	OS.kill(most.get("_pid"))
	await _az(func() -> bool: return p._dialog.visible)
	await _klikni(_tlacitko("Zkusit znovu"))
	await _klid()
	over("po pádu lekce pokračuje, kde byla", p._kurz._poradi(p._stav_kurzu) == hotovo and hotovo > 2 and _pise_do_kurzu())
	await _klikni(_tlacitko("Od začátku"))
	over("zahodit rozdělanou lekci chce potvrzení", _je_videt("Zahodit rozdělanou lekci?"))
	await _klikni(_tlacitko("Nechat ji být"))
	over("a jde si to rozmyslet", p._kurz._poradi(p._stav_kurzu) == hotovo and _pise_do_kurzu())
	await _klikni(_tlacitko("Od začátku"))
	await _klikni(_tlacitko("Zahodit a začít"))
	over("lekce začne od začátku", p._kurz._poradi(p._stav_kurzu) == 0 and _pise_do_kurzu())


# ---------------------------------------------------------------- odkazy

## Podstrčený xdg-open zapíše adresu a pak udělá `dal`.
func _prohlizec(dal: String) -> void:
	var slozka := ProjectSettings.globalize_path("user://bin")
	DirAccess.make_dir_recursive_absolute(slozka)
	var f := FileAccess.open(slozka.path_join("xdg-open"), FileAccess.WRITE)
	f.store_string("#!/bin/sh\necho \"$1\" >> '%s'\n%s\n" % [ProjectSettings.globalize_path("user://otevreno.txt"), dal])
	f.close()
	FileAccess.set_unix_permissions(slozka.path_join("xdg-open"), 0x1C0)
	if not OS.get_environment("PATH").begins_with(slozka): OS.set_environment("PATH", slozka + ":" + OS.get_environment("PATH"))


func _odkazy() -> void:
	# Prohlížeč, který drží xdg-open, dokud ho hráč nezavře. Přes OS.shell_open by hra celou tu dobu stála.
	_prohlizec("exec sleep 6")
	var predtim := DisplayServer.window_get_mode()
	DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	await cekej(20)
	over("hra běží přes celou obrazovku", DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN)
	var adresa: String = p._stav_kurzu.krok.odkaz.adresa
	var od := Time.get_ticks_msec()
	await _klikni(_tlacitko("Dokumentace: " + p._stav_kurzu.krok.odkaz.nazev))
	await _az(func() -> bool: return adresa in FileAccess.get_file_as_string("user://otevreno.txt"))
	over("odkaz dostane prohlížeč", FileAccess.get_file_as_string("user://otevreno.txt").strip_edges() == adresa)
	over("hra to řekne", p._prubeh.text().begins_with("Otevřeno v prohlížeči"))
	await _napis("echo hra jede")
	var trvalo := Time.get_ticks_msec() - od
	over("hra zatím jede dál i na celé obrazovce", trvalo < 5000 and DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN \
		and p._stav_kurzu.terminal.radky[-1].casti[0].text == "hra jede" and _pise_do_kurzu(), trvalo)
	await snimek("07-odkaz-z-cele-obrazovky")
	_prohlizec("exit 3")
	await _klikni(_tlacitko("Dokumentace: " + p._stav_kurzu.krok.odkaz.nazev))
	await _az(func() -> bool: return "nejde spustit" in p._prubeh.text())
	over("když prohlížeč nejde spustit, hra řekne adresu", adresa in p._prubeh.text())
	DisplayServer.window_set_mode(predtim)
	await cekej(20)
	_prohlizec("exit 0")
	p._prubeh.zahod()


# ---------------------------------------------------------------- všechny lekce tématu

func _cely_kurz() -> void:
	var skript := ProjectSettings.globalize_path("res://").path_join("../test/kurz-3d.mjs").simplify_path()
	var proces := OS.execute_with_pipe("node", [skript])
	hrac = proces.stdio
	hrac_pid = proces.pid
	hrac_ctenar = Thread.new()
	hrac_ctenar.start(_cti_hrace)
	var hotovych := 0
	while true:
		if not await az(func() -> bool: return not dotazy.is_empty(), 30.0):
			over("hráč neodpovídá", false)
			break
		var d: Dictionary = dotazy.pop_front()
		if d.co == "konec": break
		if d.co == "chyba":
			over("průchod kurzem: %s" % d.text, false)
			await snimek("90-chyba")
			break
		var odpoved: Variant = true
		match d.co:
			"stav":
				await _zkontroluj_krok()
				odpoved = p._stav_kurzu
			"pis": await _napis(d.text)
			"uloz": await _uloz_v_editoru(d.text)
			"okno": await _klikni(p._kurz_okna[int(d.text) - 1])
			"postup":
				await snimek("%02d-ukol" % (10 + 2 * p._stav_kurzu.ted.cislo))
				await _klikni(_tlacitko("Ukaž mi postup"))
				over("lekce %d: postup je vidět" % p._stav_kurzu.ted.cislo, p._stav_kurzu.krok.postup != null and p._stav_kurzu.krok.postup.all(func(k: Dictionary) -> bool: return _je_videt(k.kod)))
			"dalsi":
				hotovych += 1
				over("lekce %d je hotová" % p._stav_kurzu.ted.cislo, p._stav_kurzu.hotova and _je_videt("Lekce %d je hotová" % p._stav_kurzu.ted.cislo))
				await snimek("%02d-hotova" % (11 + 2 * p._stav_kurzu.ted.cislo))
				odpoved = p._stav_kurzu.dalsi != null
				if odpoved: await _klikni(_tlacitko("Lekce %d: %s" % [p._stav_kurzu.dalsi.cislo, p._stav_kurzu.dalsi.nazev]))
		hrac.store_line(JSON.stringify(odpoved))
		hrac.flush()
	hrac.store_line("null")
	hrac.flush()
	hrac_ctenar.wait_to_finish()
	over("hráč prošel celé téma %s jen podle obrazovky" % tema, hotovych == p._stav_kurzu.lekce.size(), hotovych)
	over("po poslední lekci se nabízí výběr témat", _tlacitko("Výběr témat") != null)


func _cti_hrace() -> void:
	while true:
		var radek := hrac.get_line()
		if radek.is_empty():
			if hrac.get_error() != OK or not OS.is_process_running(hrac_pid): return
			continue
		var d: Dictionary = JSON.parse_string(radek)
		(func() -> void: dotazy.append(d)).call_deferred()
		if d.co in ["konec", "chyba"]: return


## Co hráč dostane jako data, musí být i nakreslené. Každý krok se kontroluje jednou.
func _zkontroluj_krok() -> void:
	var s: Dictionary = p._stav_kurzu
	if s.krok == null: return
	var klic := "%s.%s" % [s.ted.id, s.krok.id]
	if videne.has(klic): return
	videne[klic] = true
	await cekej(3)
	var k: Dictionary = s.krok
	var texty: Array[String] = [k.nazev, _holy(k.proc)]
	if k.prikaz: texty.append(k.prikaz)
	for c: Dictionary in k.casti: texty.append_array([c.kod, _holy(c.text)])
	for v: String in k.potom: texty.append(_holy(v))
	for u: Dictionary in k.ukoly: texty.append(_holy(u.text))
	if k.soubor: texty.append(k.soubor.text)
	for m: Dictionary in s.prave: texty.append(_holy(m.vysledek if m.vysledek else m.nazev))
	var chybi := texty.filter(func(t: String) -> bool: return not _je_videt(t))
	over("%s: celý krok je na obrazovce" % klic, chybi.is_empty() and _tlacitko("Dokumentace: " + k.odkaz.nazev) != null, chybi)
	over("%s: nic se neořezává ani nepřekrývá" % klic, _orezane().is_empty() and _vlevo_od(p._okna["kurz_terminal"], p._okna["kurz"]), _orezane())
	if s.ted.id != jmeno_lekce:
		jmeno_lekce = s.ted.id
		await snimek("%02d-lekce-%d" % [9 + 2 * s.ted.cislo, s.ted.cislo])


func _uloz_v_editoru(text: String) -> void:
	over("editor leží přes terminál a výklad zůstává čitelný", p._editor.visible and _vlevo_od(p._editor._okno, p._okna["kurz"]))
	if p._stav_kurzu.krok.soubor: over("co má v souboru být, je při psaní na očích", _v_okne(p._kurz._soubor))
	if "editor" not in videne:
		videne["editor"] = true
		await snimek("08-editor")
		await _klikni(_tlacitko("Přehled lekcí"))
		over("z rozepsaného souboru nejde omylem odejít", p._editor.visible and p._v_lekci())
	if _tlacitko("Vložit obsah z kroku"): await _klikni(_tlacitko("Vložit obsah z kroku"))
	else:
		DisplayServer.clipboard_set(text)
		_klavesa(KEY_A, "", true)
		_klavesa(KEY_V, "", true)
	await cekej(3)
	over("v editoru je, co tam být má", p._editor._text.text.strip_edges() == text.strip_edges(), p._editor._text.text)
	_klavesa(KEY_S, "", true)
	await _klid()
	_klavesa(KEY_ESCAPE)
	await _klid()


# ---------------------------------------------------------------- potom

func _po_kurzu() -> void:
	await _klikni(_tlacitko("Přehled lekcí"))
	over("v přehledu jsou všechny lekce hotové", p._stav_kurzu.lekce.all(func(l: Dictionary) -> bool: return l.stav == "hotovo") and _tlacitko("Projít znovu") != null and _orezane().is_empty())
	await snimek("40-vse-hotovo")
	_klavesa(KEY_F1)
	await _klid()
	over("rozehraná hra je, kde byla", most.stav.mise.faze == "intro" and most.stav.mise.id == "m1" and _pise_do_terminalu())
	await _klikni(_tlacitko("Začít"))
	over("a jde hrát dál", most.stav.mise.faze == "run")
	over("nic nepropadlo do bytu", hlidac.chytil.is_empty(), hlidac.chytil)


# ---------------------------------------------------------------- pomůcky

func _pise_do_kurzu() -> bool:
	return root.gui_get_focus_owner() == p._kurz_terminal._vstup


static func _holy(text: String) -> String:
	return text.replace("`", "")


func _vlevo_od(jeden: Control, druhy: Control) -> bool:
	return jeden.is_visible_in_tree() and druhy.is_visible_in_tree() and jeden.get_global_rect().end.x < druhy.get_global_rect().position.x


## Prvek je v posuvníku opravdu na očích, ne odjetý pod okrajem.
func _v_okne(c: Control) -> bool:
	if c == null: return false
	var okno := p._kurz._posuvnik.get_global_rect()
	return c.get_global_rect().position.y >= okno.position.y - 1.0 and c.get_global_rect().end.y <= okno.end.y + 1.0
