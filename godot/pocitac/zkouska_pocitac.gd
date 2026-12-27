extends SceneTree
## Projde počítač skutečnými vstupy: dohraje první dvě mise a volbu ve třetí jen klávesnicí a myší a hlídá, co má hráč vidět.
## godot --path <projekt> -s res://pocitac/zkouska_pocitac.gd [-- <složka na snímky>]
## S druhým argumentem „cela“ dohraje celou kapitolu včetně poslední noci.

const Vzhled := preload("res://pocitac/vzhled.gd")
const CESKE := "Příliš žluťoučký kůň úpěl ďábelské ódy"

var chyby := 0
var soubor := "user://zkouska-pocitac-%d.json" % OS.get_process_id()
var most: Most
var p: Pocitac
var hlidac: Hlidac
var spat := 0
var zavreno := 0
var napsano := 0


## Zastupuje hru za počítačem. Dokud je počítač otevřený, nesmí se k ní nic dostat.
class Hlidac extends Node:
	var chytil: Array[String] = []

	func _unhandled_input(e: InputEvent) -> void:
		if e is InputEventKey or e is InputEventMouseButton: chytil.append(e.as_text())


func _initialize() -> void:
	await process_frame
	var pozadi := ColorRect.new()
	pozadi.color = Color("3a2a1e")
	pozadi.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.add_child(pozadi)
	pozadi.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_spust()
	hlidac = Hlidac.new()
	root.add_child(hlidac)
	await _az(func() -> bool: return not most.stav.is_empty())
	await _uvod()
	await _terminal()
	await _mise_01()
	await _zalozky()
	await _zavri_a_otevri()
	await _editor()
	await _mise_03()
	await _zmena_okna()
	if "cela" in OS.get_cmdline_user_args(): await _cela()
	await _od_zacatku()
	await _pad()
	most.queue_free()
	await most.tree_exited
	DirAccess.remove_absolute(ProjectSettings.globalize_path(soubor))
	print("POCITAC chyb: %d" % chyby)
	quit(1 if chyby else 0)


func _spust() -> void:
	most = Most.new()
	most.soubor = soubor
	root.add_child(most)
	p = (load("res://pocitac/pocitac.tscn") as PackedScene).instantiate()
	p.most = most
	root.add_child(p)
	p.chce_spat.connect(func() -> void: spat += 1)
	p.zavreno.connect(func() -> void: zavreno += 1)
	p.napsano.connect(func() -> void: napsano += 1)


# ---------------------------------------------------------------- zkoušky

func _uvod() -> void:
	_klavesa(KEY_L, "l")
	await _cekej(3)
	_over("zavřený počítač klávesy nebere", hlidac.chytil.size() == 2)
	hlidac.chytil.clear()
	most.cas = {"den": 1, "minuty": 19 * 60 + 42.0}
	p.nastav_hodiny("19:42")
	p.otevri()
	await _klid()
	_over("po otevření jde rovnou psát", _pise_do_terminalu())
	_over("úvod první mise", _je_videt("Čím víc umíš, tím míň děláš") and _je_videt("Začít"))
	_over("spát zatím nejde", p._spat.disabled)
	await _snimek("01-uvod")
	await _napis("spat")
	_over("spat před první misí jen vysvětlí proč", p.je_otevreny and spat == 0 and "první misi" in _vystup())
	await _klikni(_tlacitko("Začít"))
	_over("Začít spustí misi a fokus zůstane v terminálu", most.stav.mise.faze == "run" and _pise_do_terminalu())
	_over("nic se neořezává", _orezane().is_empty())
	await _snimek("02-prvni-krok")


func _terminal() -> void:
	napsano = 0
	await _pis("Elel 123 e")
	_over("písmena, čísla a mezery zůstanou v terminálu", _radek() == "Elel 123 e" and hlidac.chytil.is_empty())
	_over("psaní se hlásí postavě", napsano == 10)
	_klavesa(KEY_C, "", true)
	await _klid()
	_over("Ctrl+C zahodí rozepsaný řádek", _radek() == "")
	await _napis("echo " + CESKE)
	_over("diakritika", most.stav.terminal.radky[-1].casti[0].text == CESKE)
	await _napis("cat neni.txt")
	await _pis("pi")
	_klavesa(KEY_UP)
	_klavesa(KEY_UP)
	await _cekej(2)
	_over("šipka nahoru projde historii", _radek() == "echo " + CESKE)
	_klavesa(KEY_DOWN)
	_klavesa(KEY_DOWN)
	await _cekej(2)
	_over("šipka dolů vrátí rozepsaný text", _radek() == "pi")
	_klavesa(KEY_C, "", true)
	await _pis("cat poz")
	_klavesa(KEY_TAB)
	await _klid()
	_over("tabulátor doplní soubor", _radek() == "cat poznamky.txt ")
	_klavesa(KEY_C, "", true)
	await _pis("s")
	_klavesa(KEY_TAB)
	await _klid()
	_over("tabulátor nabídne možnosti", "ssh" in p._terminal._rada.text and "sudo" in p._terminal._rada.text)
	await _snimek("03-nabidka")
	_klavesa(KEY_ESCAPE)
	await _cekej(2)
	_over("Esc zavře nejdřív nabídku", p.je_otevreny and p._terminal._rada.text == "")
	_klavesa(KEY_C, "", true)
	await _pis("echo a")
	_klavesa(KEY_ENTER, "", false, true)
	await _pis("echo b")
	_over("Shift+Enter přidá řádek", _radek() == "echo a\necho b")
	_klavesa(KEY_ENTER)
	await _klid()
	_over("dva řádky poběží oba", _posledni(1) == ["b"] and _posledni(2)[0] == "a")
	DisplayServer.clipboard_set("echo prvni\necho druhy\n")
	_klavesa(KEY_V, "", true, true)
	await _cekej(3)
	_over("vložený text se nespustí sám", _radek() == "echo prvni\necho druhy")
	await _snimek("04-vice-radku")
	_klavesa(KEY_ENTER)
	await _klid()
	_over("vložené řádky poběží oba", _posledni(1) == ["druhy"])

	# Označení výstupu myší: dva řádky dlouhého výpisu.
	_klavesa(KEY_L, "", true)
	await _klid()
	_over("Ctrl+L vyčistí", _vystup() == "" and most.stav.terminal.radky.is_empty())
	await _napis("cat poznamky.txt")
	var log := p._terminal._log
	var od := log.global_position + Vector2(2, 34)
	# Označování se řídí skutečnou polohou ukazatele, tu události samy nezmění.
	Input.warp_mouse(root.get_final_transform() * od)
	await create_timer(0.1).timeout
	_mys(od, true)
	for i in 8:
		Input.warp_mouse(root.get_final_transform() * (od + Vector2(35, 7) * (i + 1)))
		await _cekej(2)
	_mys(od + Vector2(280, 56), false)
	await _cekej(3)
	var oznaceno := log.get_selected_text()
	await _snimek("05-oznaceni")
	_over("výstup jde označit a fokus zůstane v řádku", "od poskytovatele:\n  jméno:" in oznaceno and _pise_do_terminalu())
	_klavesa(KEY_C, "", true)
	await _klid()
	_over("Ctrl+C zkopíruje označené", DisplayServer.clipboard_get() == oznaceno and log.get_selected_text() == "")

	# Dlouhý výstup: drží se dole, kolečko posouvá a snímky neskáčou.
	await _napis("seq 1 900")
	await _cekej(4)
	var lista := log.get_v_scroll_bar()
	_over("dlouhý výstup drží konec", lista.value >= lista.max_value - lista.page - 2.0 and lista.max_value > 5000.0)
	var pred := lista.value
	_mys(log.global_position + Vector2(300, 200), true, MOUSE_BUTTON_WHEEL_UP)
	_mys(log.global_position + Vector2(300, 200), false, MOUSE_BUTTON_WHEEL_UP)
	await _cekej(20)
	_over("kolečko posouvá výstup a dál nepropadne", lista.value < pred and hlidac.chytil.is_empty())
	# Měří se vlastní práce, ne délka snímku: ta na sdílené kartě skáče i v klidu.
	var nejdelsi := 0
	for i in 12:
		await _napis("echo %d" % i)
		var dalsi: Dictionary = most.stav.duplicate(true)
		dalsi.terminal.radky.append(dalsi.terminal.radky[-1])
		var ted := Time.get_ticks_usec()
		p._zmena(dalsi)
		nejdelsi = maxi(nejdelsi, Time.get_ticks_usec() - ted)
		p._zmena(most.stav)
	print("POCITAC       překreslení pod dlouhým výstupem nejvýš %.1f ms" % (nejdelsi / 1000.0))
	_over("dlouhý výstup nezdržuje snímek", nejdelsi < 8000)
	await _klid()
	_over("nový příkaz výstup zase posune na konec", lista.value >= lista.max_value - lista.page - 2.0)
	await _snimek("06-dlouhy-vystup")
	_klavesa(KEY_L, "", true)
	await _klid()


func _mise_01() -> void:
	var otazka := [false]
	var kontrola := func() -> void:
		if most.stav.terminal.rezim == "hostkey" and not otazka[0]:
			otazka[0] = true
			_over("otázka na otisk klíče nahradí výzvu", "yes/no" in p._terminal._vyzva.get_parsed_text())
			await _snimek("07-otisk-klice")
	await _dohraj_misi("m1", kontrola)
	_over("ssh se zeptalo na otisk klíče", otazka[0])
	_over("splněný krok se oznámí", p._prubeh.text() != "")
	_over("první mise je dohraná psaním", most.stav.mise.faze == "done" and most.stav.mise.id == "m1")
	_over("hra drží terminál", most.stav.terminal.rezim == "app" and "Ctrl+C" in p._terminal._rada.text)
	await _snimek("10-konec-mise")
	await _napis("ls")
	_over("příkaz, který nikdo nepřečte, zůstane v řádku", _radek() == "ls" and "nikdo nepřečetl" in p._terminal._rada.text)
	_klavesa(KEY_C, "", true)
	await _klid()
	_over("Ctrl+C hru ukončí", most.stav.terminal.rezim == null and most.stav.sit.hraci == 0)
	await _napis("./start.sh")
	_over("a zase ji pustí", most.stav.terminal.rezim == "app" and most.stav.sit.hraci == 5)
	await _napis("spat")
	_over("spat z terminálu jen ohlásí spánek a zavře počítač", spat == 1 and zavreno == 1 and not p.je_otevreny and most.stav.den == 1)
	p.otevri()
	await _klid()


func _zalozky() -> void:
	await _napis("dalsi")
	_over("další mise začíná úvodem", most.stav.mise.id == "m2" and _je_videt("Kde je sakra můj server?"))
	await _snimek("11-uvod-druhe-mise")
	await most.zeptej_se({"co": "spat"})  # noc patří bytu, tady stojí za něj zkouška
	await _napis("start")
	_klavesa(KEY_F2)
	await _klid()
	_over("F2 otevře strom", _je_videt("Zdroje (otevřou se v prohlížeči)"))
	_over("strom se neořezává", _orezane().is_empty())
	await _snimek("12-strom")
	_klavesa(KEY_RIGHT)
	await _cekej(2)
	_klavesa(KEY_ENTER)
	await _cekej(3)
	_over("strom jde projít klávesnicí", p._okna["zalozka"].obsah.get_child(0).vybrano() == "networking" and _je_videt("Jak ji odemknout:"))
	await _snimek("13-strom-zamcene")
	await _klikni(p._tlacitka["reporty"])
	_over("noční report", _je_videt("Noc po dni 1") and _je_videt("Notebook usnul, SSH spojení spadlo"))
	_over("report se neořezává", _orezane().is_empty())
	await _snimek("14-reporty")
	_klavesa(KEY_F3)
	await _klid()
	_over("prázdný inventář to řekne", _je_videt("Zatím prázdný. Jakmile v editoru napíšeš první soubor, objeví se tady a půjde zkopírovat."))
	_klavesa(KEY_ESCAPE)
	await _klid()
	_over("Esc ze záložky vede na provoz, ne od počítače", p.je_otevreny and p._zalozka == "provoz" and _pise_do_terminalu())


func _zavri_a_otevri() -> void:
	await _pis("rozepsan")
	_klavesa(KEY_ESCAPE)
	await _cekej(3)
	_over("Esc v terminálu vstane od počítače", not p.je_otevreny and zavreno == 2)
	hlidac.chytil.clear()
	_klavesa(KEY_E, "e")
	await _cekej(20)
	_over("po zavření klávesy patří zase hře", hlidac.chytil.size() == 2 and not p.visible)
	hlidac.chytil.clear()
	var krok: String = most.stav.mise.ted.id
	# Nový proces i nová obrazovka: postup musí přežít v souboru.
	most.queue_free()
	p.queue_free()
	await most.tree_exited
	_spust()
	await _az(func() -> bool: return not most.stav.is_empty())
	p.nastav_hodiny("7:15")
	p.otevri()
	await _klid()
	_over("postup zůstal", most.stav.mise.id == "m2" and most.stav.mise.ted.id == krok and most.stav.mise.hvezdy.size() == 3)
	_over("po zavření a otevření jde zase psát", _pise_do_terminalu())
	await _snimek("15-po-otevreni")


func _editor() -> void:
	await _napis("exit")
	await _napis("nano poznamka.txt")
	_over("nano otevře editor", p._editor.visible and p._editor._text.has_focus())
	await _pis("radek")
	_klavesa(KEY_ENTER)
	_klavesa(KEY_TAB)
	await _pis("e L 1")
	await _cekej(2)
	_over("tabulátor v editoru jsou dvě mezery", p._editor._text.text == "radek\n  e L 1")
	_klavesa(KEY_ESCAPE)
	await _cekej(3)
	_over("neuložené změny se připomenou", p._editor.visible and _je_videt("Máš neuložené změny."))
	await _snimek("16-neulozeno")
	_klavesa(KEY_ESCAPE)
	await _cekej(2)
	_klavesa(KEY_S, "", true)
	await _klid()
	_over("Ctrl+S uloží", _je_videt("Uloženo.") and most.stav.editor.obsah == "radek\n  e L 1\n")
	_klavesa(KEY_X, "", true)
	await _klid()
	_over("Ctrl+X zavře a vrátí fokus terminálu", not p._editor.visible and _pise_do_terminalu())
	await _napis("sudo touch /etc/cizi && nano /etc/cizi")
	_over("cizí soubor je jen pro čtení", most.stav.editor != null and most.stav.editor.jen_cist and not p._editor._text.editable)
	_klavesa(KEY_TAB)
	await _pis("x")
	await _cekej(2)
	_over("a nic se do něj nenapíše", p._editor._text.text == "")
	await _snimek("17-jen-pro-cteni")
	_klavesa(KEY_ESCAPE)
	await _klid()
	_klavesa(KEY_F3)
	await _klid()
	_over("inventář ukáže napsaný soubor", _je_videt("poznamka.txt"))
	await _klikni(_tlacitko("Zkopírovat do schránky"))
	_over("soubor z inventáře je ve schránce", DisplayServer.clipboard_get() == "radek\n  e L 1\n")
	_over("inventář se neořezává", _orezane().is_empty())
	await _snimek("18-inventar")
	_klavesa(KEY_ESCAPE)
	await _klid()
	_over("klik na server připraví přihlášení", await _klik_na_server("vps-01") == "ssh vps-01")
	_klavesa(KEY_C, "", true)


func _klik_na_server(jmeno: String) -> String:
	await _klikni(p._mapa._uzly[jmeno])
	return _radek()


func _mise_03() -> void:
	await _dohraj_misi("m2")
	_over("druhá mise je dohraná i s editorem", most.stav.mise.faze == "done" and most.stav.mise.id == "m2")
	await _snimek("20-konec-druhe-mise")
	await _klikni(_tlacitko("Mise 03"))
	await _napis("start")
	for i in 10:
		if most.stav.mise.get("ted") and most.stav.mise.ted.moznosti.is_empty(): await _dohraj_krok()
	await _snimek("21-volby")
	_over("volby jsou vidět i s cenou", _je_videt("1. Koupit výkonnější server") and _je_videt("$160"))
	var penize: float = most.stav.penize
	var druhy: Dictionary = most.stav.mise.ted.moznosti.filter(func(m: Dictionary) -> bool: return "druhý server" in m.nazev)[0]
	await _klikni(_tlacitko_s(druhy.nazev))
	_over("koupě druhého serveru", most.stav.penize == penize - druhy.cena and most.stav.sit.servery.size() == 3 and _pise_do_terminalu())
	_over("mapa ukazuje load balancer a oba servery", p._mapa._uzly.size() == 3 and _orezane().is_empty())
	p._prubeh.zahod()
	p._mise.prikaz.emit({"co": "vyber", "id": druhy.id})
	await _az(func() -> bool: return p._prubeh.text() != "")
	_over("odmítnutá volba se vysvětlí", p._prubeh.text().begins_with("Tohle teď nejde"))
	p._prubeh.zahod()
	await _cekej(30)
	await _snimek("22-druhy-server")


## Hráč přetáhne okno jinam nebo přepne na celou obrazovku, zatímco sedí u počítače.
func _zmena_okna() -> void:
	var puvodni := root.size
	for v: Vector2i in [Vector2i(1920, 1080), Vector2i(1720, 720), Vector2i(1280, 800), puvodni]:
		await _velikost_okna(v)
		var jmeno := "%d×%d" % [v.x, v.y]
		_over("%s: obrazovka je uprostřed a do meze" % jmeno, _uprostred())
		_over("%s: nic se neořezává %s" % [jmeno, _orezane()], _orezane().is_empty())
		var lista := p._terminal._log.get_v_scroll_bar()
		_over("%s: výstup zůstal na konci" % jmeno, lista.value >= lista.max_value - lista.page - 2.0)
		await _klikni(_tlacitko("Strom"))
		_over("%s: klik na záložku" % jmeno, p._zalozka == "strom" and _orezane().is_empty())
		await _klikni(p._okna["zalozka"].obsah.get_child(0)._tlacitka["dns"])
		_over("%s: klik na téma úplně jinde" % jmeno, p._okna["zalozka"].obsah.get_child(0).vybrano() == "dns")
		await _klikni(_tlacitko("Provoz"))
		_klavesa(KEY_C, "", true)
		await _klid()
		await _klikni(p._mapa._uzly["vps-02"])
		_over("%s: klik na server v mapě" % jmeno, _radek() == "exit" and _pise_do_terminalu())
		await _snimek("23-okno-%dx%d" % [v.x, v.y])
		_klavesa(KEY_C, "", true)
		await _klid()
	await _napis("nano poznamka.txt")
	await _velikost_okna(Vector2i(1720, 720))
	_over("otevřený editor zůstane uprostřed", p._editor._okno.get_global_rect().get_center().distance_to(root.get_visible_rect().size * 0.5) < 1.5 and _orezane().is_empty())
	await _klikni(_tlacitko("Zavřít"))
	_over("a jde zavřít klikem", not p._editor.visible)
	p.zavri()
	await _velikost_okna(puvodni)
	p.otevri()
	await _klid()
	_over("změna u zavřeného počítače se projeví po otevření", _uprostred() and _orezane().is_empty())


func _velikost_okna(v: Vector2i) -> void:
	root.size = v
	await _az(func() -> bool: return DisplayServer.window_get_size() == v and absf(root.get_visible_rect().size.aspect() - Vector2(v).aspect()) < 0.01)
	await _cekej(6)


## Obrazovka je vystředěná, využívá šířku a nad mezí už neroste.
func _uprostred() -> bool:
	var platno := root.get_visible_rect().size
	var r := p._obrazovka.get_global_rect()
	return r.get_center().distance_to(platno * 0.5) < 1.0 and is_equal_approx(r.size.x, minf(platno.x - 60.0, 2400.0)) and is_equal_approx(r.size.y, platno.y - 52.0)


func _cela() -> void:
	for id: String in ["m3", "m4", "boss"]:
		if most.stav.mise.id != id:
			await _napis("dalsi")
			await _snimek("30-uvod-" + id)
			await _napis("start")
		await _dohraj_misi(id)
		_over("mise %s je dohraná" % id, most.stav.mise.faze == "done" and most.stav.mise.id == id)
		await _cekej(20)
		await _snimek("31-konec-" + id)
	await most.zeptej_se({"co": "spat"})
	await _napis("dalsi")
	_over("konec kapitoly", most.stav.mise.faze == "free" and _je_videt(most.stav.mise.nazev) and _orezane().is_empty())
	await _snimek("32-konec-kapitoly")
	for i in 3:
		var zalozka: String = ["strom", "inventar", "reporty"][i]
		_klavesa([KEY_F2, KEY_F3, KEY_F4][i])
		await _klid()
		_over("záložka %s se neořezává" % zalozka, _orezane().is_empty())
		await _snimek("%d-%s-konec" % [33 + i, zalozka])
	_klavesa(KEY_F1)
	await _klid()


func _od_zacatku() -> void:
	# Na konci kapitoly už žádná mise neběží, vrací se k té poslední.
	var id: String = "boss" if most.stav.mise.faze == "free" else most.stav.mise.id
	await _klikni(_tlacitko("Začít znovu"))
	await _snimek("40-zacit-znovu")
	_klavesa(KEY_ESCAPE)
	await _klid()
	_over("Esc dialog jen zavře", p.je_otevreny and not p._dialog.visible and _pise_do_terminalu())
	if most.stav.jde_vratit:
		await _klikni(_tlacitko("Začít znovu"))
		await _klikni(_tlacitko("Tuhle misi od začátku"))
		_over("mise od začátku", most.stav.mise.faze == "intro" and most.stav.mise.id == id)
	await _klikni(_tlacitko("Začít znovu"))
	_over("na úvodu mise není co vracet", _tlacitko("Tuhle misi od začátku") == null)
	await _klikni(_tlacitko("Smazat a začít od nuly"))
	_over("nová hra", most.stav.mise.id == "m1" and most.stav.mise.faze == "intro" and _pise_do_terminalu())


func _pad() -> void:
	await _napis("start")
	var padu := [0]
	most.spadlo.connect(func(_duvod: String) -> void: padu[0] += 1)
	OS.kill(most.get("_pid"))
	await _az(func() -> bool: return p._dialog.visible)
	_over("pád hry se vysvětlí", _je_videt("Počítač se zasekl"))
	await _snimek("41-pad")
	await _klikni(_tlacitko("Zkusit znovu"))
	await _az(func() -> bool: return most.bezi and most.stav.mise.faze == "run")
	if not most.bezi: print("POCITAC       most po restartu neběží, dialog %s, padů %d" % ["pořád visí" if p._dialog.visible else "je zavřený", padu[0]])
	await _napis("echo zase bezi")
	_over("po pádu jde hrát dál", _posledni(1) == ["zase bezi"])
	OS.kill(most.get("_pid"))
	await _az(func() -> bool: return p._dialog.visible)
	_over("i druhý pád se ohlásí", _je_videt("Počítač se zasekl"))
	_klavesa(KEY_ESCAPE)
	await _cekej(3)
	_over("od spadlého počítače jde vstát", not p.je_otevreny)


# ---------------------------------------------------------------- hraní podle nápovědy

func _dohraj_misi(id: String, po_akci := Callable()) -> void:
	for i in 20:
		if most.stav.mise.faze != "run" or most.stav.mise.id != id: return
		var krok: String = most.stav.mise.ted.id
		await _dohraj_krok(po_akci)
		if most.stav.mise.ted and most.stav.mise.ted.id == krok: return  # řešení nezabralo, dokola by to nepomohlo


func _dohraj_krok(po_akci := Callable()) -> void:
	var krok: String = most.stav.mise.ted.id
	for i in 6:
		if most.stav.mise.ted.stupen >= most.stav.mise.ted.stupnu: break
		if i % 2: await _klikni(_tlacitko("Další nápověda (%d/5)" % i))
		else:
			# Prázdný řádek pustí tabulátor dál, první na řadě je panel mise.
			for j in 30:
				_klavesa(KEY_TAB)
				await _cekej(1)
				var drzi := root.gui_get_focus_owner()
				if drzi is Button and (drzi.text == "Poraď mi, Bohouši" or drzi.text.begins_with("Další nápověda")): break
			_klavesa(KEY_ENTER)
			await _klid()
	_over("krok %s: pět stupňů nápovědy a fokus zpátky v terminálu" % krok, most.stav.mise.ted.stupen == 5 and _pise_do_terminalu())
	await _cekej(3)
	if krok in ["login", "start"]: await _snimek("08-reseni-" + krok)
	if _orezane(): _over("krok %s se neořezává: %s" % [krok, _orezane()], false)
	for a: Dictionary in most.stav.mise.ted.reseni:
		if a.klavesy: _klavesa(KEY_C, "", true)
		elif a.prikaz: await _napis(a.prikaz)
		await _klid()
		if a.soubor:
			if not p._editor.visible: _over("editor pro %s" % a.soubor, false)
			await _cekej(2)
			if krok == "service":
				_klavesa(KEY_TAB, "", false, true)
				await _cekej(2)
				for j in 4:
					var na := root.gui_get_focus_owner() as Button
					if na == null or na.text == "Vložit řešení z nápovědy": break
					_klavesa(KEY_TAB, "", false, true)
					await _cekej(2)
				_klavesa(KEY_ENTER)
				await _cekej(2)
				_over("řešení jde vložit i klávesnicí", p._editor._text.text.strip_edges() == (most.stav.editor.reseni as String).strip_edges() and p._editor._text.has_focus())
			else: await _klikni(_tlacitko("Vložit řešení z nápovědy"))
			await _snimek("19-editor")
			_klavesa(KEY_S, "", true)
			await _klid()
			_klavesa(KEY_ESCAPE)
			await _klid()
		if po_akci.is_valid(): await po_akci.call()
		if not most.stav.mise.ted or most.stav.mise.ted.id != krok: return
	_over("krok %s po celém řešení" % krok, false)


# ---------------------------------------------------------------- co je vidět

func _vystup() -> String:
	return p._terminal._log.get_parsed_text()


func _radek() -> String:
	return p._terminal._vstup.text


func _posledni(kolik: int) -> Array:
	return most.stav.terminal.radky.slice(-kolik).map(func(r: Dictionary) -> String: return r.casti[-1 if kolik == 1 else 0].text)


func _pise_do_terminalu() -> bool:
	return root.gui_get_focus_owner() == p._terminal._vstup


func _viditelne(typ: String) -> Array:
	return p.find_children("*", typ, true, false).filter(func(c: Control) -> bool: return c.is_visible_in_tree())


func _je_videt(text: String) -> bool:
	return _viditelne("Label").any(func(l: Label) -> bool: return l.text == text) or _tlacitko(text) != null \
		or _viditelne("RichTextLabel").any(func(r: RichTextLabel) -> bool: return text in r.get_parsed_text())


func _tlacitko(text: String) -> Button:
	for b: Button in _viditelne("Button"):
		if b.text == text: return b
	return null


func _tlacitko_s(jmeno: String) -> Button:
	for b: Button in _viditelne("Button"):
		if b.accessibility_name == jmeno: return b
	return null


## Texty, které se nevejdou do svého místa, nebo přečuhují z okna.
func _orezane() -> Array[String]:
	var spatne: Array[String] = []
	for c: Control in _viditelne("Label") + _viditelne("Button") + _viditelne("RichTextLabel"):
		var text: String = c.get_parsed_text() if c is RichTextLabel else c.get("text")
		var potreba := c.get_combined_minimum_size()
		if c is Label and (c as Label).text_overrun_behavior != TextServer.OVERRUN_NO_TRIMMING: potreba.x = (c as Label).get_theme_font("font").get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, (c as Label).get_theme_font_size("font_size")).x
		if potreba.x > c.size.x + 1.0 or potreba.y > c.size.y + 1.0: spatne.append("%s %s < %s" % [text.left(40), c.size, potreba])
		var r := c.get_global_rect()
		var okno := c.get_parent()
		while okno and not okno is ScrollContainer and okno != p._koren: okno = okno.get_parent()
		var meze: Rect2 = (okno as Control).get_global_rect() if okno is ScrollContainer else p._obrazovka.get_global_rect()
		if r.position.x < meze.position.x - 1.0 or r.end.x > meze.end.x + 1.0: spatne.append("%s přečuhuje do strany" % text.left(40))
		if not okno is ScrollContainer and r.end.y > meze.end.y + 1.0: spatne.append("%s přečuhuje dolů" % text.left(40))
	return spatne


# ---------------------------------------------------------------- vstupy

func _napis(text: String) -> void:
	await _pis(text)
	_klavesa(KEY_ENTER)
	await _klid()


func _pis(text: String) -> void:
	for znak in text: _klavesa(OS.find_keycode_from_string(znak.to_upper()), znak)
	await _cekej(2)


func _klavesa(k: Key, znak := "", ctrl := false, shift := false) -> void:
	for dolu: bool in [true, false]:
		var e := InputEventKey.new()
		e.keycode = k
		e.physical_keycode = k
		e.unicode = znak.unicode_at(0) if znak and dolu else 0
		e.ctrl_pressed = ctrl
		e.shift_pressed = shift
		e.pressed = dolu
		Input.parse_input_event(e)
	Input.flush_buffered_events()


func _klikni(kam: Control) -> void:
	if kam == null:
		_over("tlačítko, na které se má kliknout, tu není", false)
		return
	var okno := kam.get_parent()
	while okno and not okno is ScrollContainer: okno = okno.get_parent()
	if okno:
		(okno as ScrollContainer).ensure_control_visible(kam)
		await _cekej(3)
	_mys(kam.get_global_rect().get_center(), true)
	_mys(kam.get_global_rect().get_center(), false)
	await _klid()


func _mys(kde: Vector2, dolu: bool, tlacitko := MOUSE_BUTTON_LEFT) -> void:
	if dolu: _pohyb(kde, false)
	var e := InputEventMouseButton.new()
	e.button_index = tlacitko
	e.pressed = dolu
	e.position = root.get_final_transform() * kde
	e.global_position = e.position
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if dolu and tlacitko == MOUSE_BUTTON_LEFT else 0
	Input.parse_input_event(e)
	Input.flush_buffered_events()


func _pohyb(kde: Vector2, tazeni: bool) -> void:
	var e := InputEventMouseMotion.new()
	e.position = root.get_final_transform() * kde
	e.global_position = e.position
	e.button_mask = MOUSE_BUTTON_MASK_LEFT if tazeni else 0
	Input.parse_input_event(e)
	Input.flush_buffered_events()


## Počká, až hra odpoví na všechno a obrazovka se srovná.
func _klid() -> void:
	await _cekej(2)
	await _az(func() -> bool: return most._cekaji.is_empty())
	await _cekej(4)


func _az(podminka: Callable) -> void:
	var od := Time.get_ticks_msec()
	while not podminka.call():
		if Time.get_ticks_msec() - od > 8000:
			_over("čekání skončilo bez výsledku", false)
			return
		await process_frame


func _cekej(n: int) -> void:
	for i in n: await process_frame


func _over(co: String, ok: bool) -> void:
	print("POCITAC %s %s" % ["OK   " if ok else "CHYBA", co])
	if not ok: chyby += 1


func _snimek(jmeno: String) -> void:
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): return
	await _cekej(3)
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[0].path_join(jmeno + ".png"))
