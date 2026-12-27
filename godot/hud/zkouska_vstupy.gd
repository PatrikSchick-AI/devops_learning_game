extends SceneTree
## Projde rozhraní skutečnými vstupy a ohlásí, co nesedí:
## godot --path <projekt> --resolution 1920x1080 -s res://hud/zkouska_vstupy.gd [-- xdotool]
## S parametrem xdotool jdou vstupy přes okenní systém (jen uvnitř gamescope, jinak by hýbaly skutečnou myší).

## Čísla jsou kódy kláves: podle jména by xdotool přidal Ctrl nebo NumLock.
const KLAVESY: Dictionary[Key, String] = {KEY_SPACE: "space", KEY_ESCAPE: "Escape", KEY_ENTER: "Return", KEY_UP: "Up", KEY_DOWN: "Down", KEY_LEFT: "Left", KEY_RIGHT: "Right",
	KEY_PAGEDOWN: "Next", KEY_F1: "67", KEY_E: "e", KEY_H: "h", KEY_L: "l", KEY_W: "w", KEY_KP_2: "88"}

var chyby := 0
var pocet := 0
var pres_okno := "xdotool" in OS.get_cmdline_user_args()
var s: Node
var hud: CanvasLayer


func _initialize() -> void:
	for cast: Callable in [_propadnuti, _spodni_lista, _odpovedi, _dalsi_replika, _panel, _panel_kolecko, _nabidka, _report, _budik, _tma, _oznameni, _popisek, _napoveda, _znacky_a_h]:
		s = (load("res://hud/zkouska_hud.tscn") as PackedScene).instantiate()
		root.add_child(s)
		await _cekej(4)  # uzly jsou připravené až s prvním snímkem
		hud = s.hud
		print("VSTUPY — ", cast.get_method())
		await cast.call()
		s.free()
		await _cekej(2)
	print("VSTUPY okno %s, vstupy %s, kontrol %d, chyb %d" % [root.size, "přes xdotool" if pres_okno else "přes Input", pocet, chyby])
	quit(1 if chyby else 0)


# --- části ---

func _propadnuti() -> void:
	hud.oznam("Karel ti poslal 4 000 Kč", "dobre")
	hud.prubeh("Vaříš večeři", 0.4)
	await _cekej(20)
	for bod: Vector2 in [Vector2(960, 540), Vector2(30, 220), Vector2(1300, 38 + 60), Vector2(1200, 700)]:
		await _klik(bod)
		_ceka("klik do bytu %s propadne" % bod, [], ["mys 1"])
	for c: Array in [["karta postavy", Vector2(300, 150)], ["portrét", Vector2(83, 85)], ["horní lišta", Vector2(700, 38)], ["peníze", Vector2(1560, 38)],
			["úkol", Vector2(1700, 150)], ["mezera mezi tlačítky lišty", Vector2(657, 1000)]]:
		await _klik(c[1])
		_ceka("%s klik zachytí" % c[0], [], [])
	await _klik(Vector2(960, 540), MOUSE_BUTTON_RIGHT)
	_ceka("pravé tlačítko propadne", [], ["mys 2"])
	await _klik(Vector2(960, 540), MOUSE_BUTTON_WHEEL_UP)
	_ceka("kolečko propadne", [], ["mys 4"])
	await _klavesa(KEY_L)
	_ceka("cizí klávesa propadne", [], ["klavesa L"])


func _spodni_lista() -> void:
	hud.skryj_rozhovor()
	await _klavesa(KEY_2)
	_ceka("klávesa 2", ["akce 2"], [])
	await _klavesa(KEY_KP_2)
	_ceka("dvojka na číselném bloku", ["akce 2"], [])
	await _klik(_stred("ListaAkci/Akce4"))
	_ceka("klik na tlačítko 4", ["akce 4"], [])
	await _klik(_stred_uzlu(_u("HorniLista").get_child(3)))
	_ceka("klik na rychlost", ["rychlost_zmenena 2"], [])
	hud.skryj_rozhovor()
	await _klavesa(KEY_SPACE)
	_ceka("mezerník těsně po rozhovoru čas nezastaví", [], [])
	await create_timer(hud.DOZVUK_MS / 1000.0 + 0.1).timeout
	await _klavesa(KEY_SPACE)
	_ceka("mezerník bez rozhovoru zastaví čas", ["rychlost_zmenena 0"], [])


func _odpovedi() -> void:
	s.volby_tri()
	await _cekej(3)
	await _klavesa(KEY_2)
	_ceka("dvojka vybere odpověď, ne telefon", ["zvoleno 1"], [])
	_over("odpovědi po volbě zmizí", not _u("Rozhovor").ma_volby())
	await _klavesa(KEY_2)
	_ceka("po volbě patří dvojka zase liště", ["akce 2"], [])
	s.volby_tri()
	await _cekej(3)
	await _klavesa(KEY_4)
	_ceka("čtyřka u tří odpovědí neudělá nic", [], [])
	await _klavesa(KEY_5)
	_ceka("pětka jde i při rozhovoru", ["akce 5"], [])
	await _klavesa(KEY_SPACE)
	_ceka("mezerník s odpověďmi nepřeskočí volbu", [], [])
	await _klavesa(KEY_DOWN)
	await _klavesa(KEY_DOWN)
	await _klavesa(KEY_ENTER)
	_ceka("šipky a Enter", ["zvoleno 1"], [])
	s.volby_napovedy()
	await _cekej(3)
	var popisky: Array = _u("Rozhovor")._odpovedi.find_children("*", "Label", true, false).map(func(l: Label) -> String: return l.text)
	_over("pod odpovědí je nápověda", popisky.size() == 6 and "Záloha" in popisky[1])
	await _klavesa(KEY_3)
	_ceka("s nápovědami vybírá číslo stejně", ["zvoleno 2"], [])
	s.volby_ctyri()
	await _cekej(3)
	await _klik(_stred_uzlu(_u("Rozhovor")._odpovedi.get_child(2)))
	_ceka("klik na třetí odpověď", ["zvoleno 2"], [])
	s.posta()
	s.volby_tri()
	_ceka("odpovědi zavřou otevřený panel", ["panel_zavren 3"], [])
	await _klavesa(KEY_1)
	_ceka("jednička pak platí odpovědi", ["zvoleno 0"], [])
	s.volby_tri()
	s.posta()
	await _cekej(3)
	await _klavesa(KEY_3)
	_ceka("nad otevřeným panelem trojka zavře panel", ["panel_zavren 3"], [])
	await _klavesa(KEY_3)
	_ceka("a potom zase vybere odpověď", ["zvoleno 2"], [])


func _dalsi_replika() -> void:
	var text: Label = _u("Rozhovor")._text
	hud.rekni("Karel", s.DLOUHY)
	await _cekej(5)
	_over("replika se vypisuje", text.visible_characters >= 0 and text.visible_characters < 60)
	await _klavesa(KEY_SPACE)
	_ceka("první mezerník jen dopíše", [], [])
	_over("text je celý", text.visible_characters == -1)
	await _klavesa(KEY_SPACE)
	_ceka("druhý mezerník jde dál", ["dal"], [])
	hud.rekni("hrac", s.DLOUHY)
	await _cekej(5)
	_over("hráč mluví pod svým jménem", _u("Rozhovor").mluvci == "Patrik")
	await _klik(_stred("Rozhovor"))
	_ceka("první klik jen dopíše", [], [])
	await _klik(_stred("Rozhovor"))
	_ceka("druhý klik jde dál", ["dal"], [])


func _panel() -> void:
	s.posta()
	await _cekej(15)
	var p := _u("Panel")
	_over("tlačítko panelu svítí", _u("ListaAkci/Akce3").aktivni and not _u("ListaAkci/Akce2").aktivni)
	_over("rozhraní si bere klávesy", hud.bere_klavesy())
	await _klavesa(KEY_ESCAPE)
	_ceka("Esc panel zavře a hru neukončí", ["panel_zavren 3"], [])
	_over("tlačítko zhasne", not _u("ListaAkci/Akce3").aktivni)
	await _klavesa(KEY_ESCAPE)
	_ceka("další Esc propadne hlavní scéně", [], ["klavesa Escape"])
	s.posta()
	await _klavesa(KEY_3)
	_ceka("stejné číslo zavře", ["panel_zavren 3"], [])
	s.posta()
	await _cekej(2)
	await _klik(_stred("ListaAkci/Akce3"))
	_ceka("stejné tlačítko zavře", ["panel_zavren 3"], [])
	s.posta()
	await _cekej(2)
	await _klik(_stred_uzlu(p.find_child("Zavrit", true, false)))
	_ceka("křížek zavře", ["panel_zavren 3"], [])
	s.posta()
	await _klavesa(KEY_4)
	_ceka("jiné číslo panel vymění", ["panel_zavren 3", "akce 4"], [])
	s.posta()
	await _cekej(3)
	await _klavesa(KEY_ENTER)
	_ceka("Enter udělá první činnost", ["panel_akce 3 karel1 prijmout"], [])
	await _klavesa(KEY_RIGHT)
	await _klavesa(KEY_ENTER)
	_ceka("šipka vpravo a Enter druhou", ["panel_akce 3 karel1 odepsat"], [])
	await _klik(_stred_uzlu(p._akce.get_child(2)))
	_ceka("nedostupná činnost jen spolkne klik", [], [])
	await _klik(_stred_uzlu(p._akce.get_child(0)))
	_ceka("klik na činnost", ["panel_akce 3 karel1 prijmout"], [])
	await _klavesa(KEY_DOWN)
	_over("šipka dolů vybere druhou položku", p._seznam.vybrany == 1)
	await _klavesa(KEY_ENTER)
	_ceka("bez dostupné činnosti Enter nic neudělá", [], [])
	await _klik(_stred_uzlu(p._seznam.get_child(2)))
	_over("klik vybere třetí položku", p._seznam.vybrany == 2)
	s.posta()
	_over("nová data nechají výběr", p._seznam.vybrany == 2)
	await _klik(Vector2(960, 780))
	_ceka("klik do prázdna panelu nepropadne", [], [])
	await _klik(Vector2(700, 870))
	_ceka("klik vedle panelu propadne", [], ["mys 1"])
	_over("panel zůstal otevřený", p.cislo == 3)


func _panel_kolecko() -> void:
	s.dlouhy_seznam()
	await _cekej(15)
	var posun: ScrollContainer = _u("Panel")._posun_seznamu
	var nad := posun.get_global_rect().get_center()
	await _klik(nad, MOUSE_BUTTON_WHEEL_DOWN)
	_over("kolečko posune seznam", posun.scroll_vertical > 0)
	for i in 60:
		await _klik(nad, MOUSE_BUTTON_WHEEL_DOWN, 1)
	var bar := posun.get_v_scroll_bar()
	_over("seznam dojel na konec", posun.scroll_vertical >= int(bar.max_value - bar.page) - 1)
	_ceka("kolečko z konce seznamu nepropadne", [], [])
	for i in 23:
		await _klavesa(KEY_DOWN, 1)
	_over("šipky dojdou na poslední položku", _u("Panel")._seznam.vybrany == 23)
	await _cekej(3)
	_over("a ta je vidět", posun.get_global_rect().grow(2).encloses((_u("Panel")._seznam.get_child(23) as Control).get_global_rect()))
	await _klik(Vector2(960, 220), MOUSE_BUTTON_WHEEL_DOWN)
	_ceka("kolečko nad nadpisem panelu nepropadne", [], [])


func _nabidka() -> void:
	s.nabidka()
	await _cekej(3)
	await _klavesa(KEY_2)
	_ceka("nedostupná činnost neudělá nic", [], [])
	_over("nabídka zůstala otevřená", _u("Nabidka").otevreno)
	await _klavesa(KEY_3)
	_ceka("číslo vybere činnost, ne panel", ["akce_mista kafe"], [])
	_over("po výběru se zavře", not _u("Nabidka").otevreno)
	s.nabidka()
	await _cekej(3)
	await _klavesa(KEY_DOWN)
	await _klavesa(KEY_E)
	_ceka("šipka přeskočí nedostupnou, E potvrdí", ["akce_mista kafe"], [])
	s.nabidka()
	await _cekej(3)
	await _klik(_stred_uzlu(_u("Nabidka")._seznam.get_child(0)))
	_ceka("klik na činnost", ["akce_mista pizza"], [])
	s.nabidka()
	await _cekej(3)
	await _klavesa(KEY_ESCAPE)
	_ceka("Esc nabídku zavře", [], [])
	_over("je zavřená", not _u("Nabidka").otevreno)
	s.nabidka()
	await _cekej(3)
	var r := _u("Nabidka").get_global_rect()
	await _klik(r.position + Vector2(6, 6))
	_ceka("klik do okraje nabídky nepropadne", [], [])
	await _klik(Vector2(960, 640))
	_ceka("klik vedle propadne", [], ["mys 1"])
	_over("a nabídku zavře", not _u("Nabidka").otevreno)
	s.nabidka()
	s.posta()
	_over("panel nabídku zavře", not _u("Nabidka").otevreno)


func _report() -> void:
	s.report()
	await _cekej(30)
	await _klik(Vector2(60, 600))
	await _klavesa(KEY_2)
	await _klavesa(KEY_H)
	_ceka("report drží klávesy i kliknutí", [], [])
	await _klavesa(KEY_E)
	_ceka("E report zavře", ["report_zavren"], [])
	s.report()
	await _cekej(3)
	await _klavesa(KEY_ESCAPE)
	_ceka("Esc také a hru neukončí", ["report_zavren"], [])
	s.report()
	await _cekej(30)
	await _klik(_stred_uzlu(_u("Report").find_child("ZacitDen", true, false)))
	_ceka("tlačítko Začít den", ["report_zavren"], [])


func _budik() -> void:
	s.budik()
	await _cekej(12)
	await _klavesa(KEY_2)
	await _klavesa(KEY_L)
	_ceka("budík drží ostatní klávesy", [], [])
	await _klavesa(KEY_E)
	_ceka("E telefon vezme", ["budik_vypnut"], [])
	await _klavesa(KEY_E)
	_ceka("podruhé už ne, E platí výzvě", ["promluvit"], [])
	s.budik()
	await _cekej(12)
	await _klik(Vector2(960, 540))
	_ceka("klik telefon vezme a nepropadne", ["budik_vypnut"], [])


func _tma() -> void:
	hud.ztmav(1.0, 0.2)
	await _cekej(25)
	await _klik(Vector2(960, 540))
	await _klik(Vector2(960, 540), MOUSE_BUTTON_WHEEL_DOWN)
	await _klavesa(KEY_2)
	_ceka("ve tmě nejde klikat ani otevírat", [], [])
	hud.ztmav(0.0, 0.2)
	await _cekej(25)
	_over("tma zmizela", not _u("Tma").visible)
	await _klik(Vector2(960, 540))
	_ceka("po probuzení jde klikat do bytu", [], ["mys 1"])
	hud.ztmav(0.3, 0.0)
	await _klik(Vector2(960, 540))
	_ceka("slabé ztmavení klik pustí", [], ["mys 1"])


func _oznameni() -> void:
	for i in 6:
		hud.oznam("Zpráva %d" % i, "info")
	_over("ve frontě jsou nejvýš čtyři a zůstaly nejnovější", _hlasky() == ["Zpráva 2", "Zpráva 3", "Zpráva 4", "Zpráva 5"])
	hud.oznam("Zpráva 5", "info")
	_over("stejná hláška se neopakuje", _hlasky().size() == 4)
	hud.ztmav(1.0, 0.0)
	await create_timer(5.0).timeout
	_over("pod tmou oznámení počkají", _hlasky().size() == 4)
	hud.ztmav(0.0, 0.0)
	await create_timer(5.0).timeout
	_over("a na světle sama zmizí", _hlasky().is_empty())


func _hlasky() -> Array:
	return _u("Oznameni")._karty.map(func(k: Control) -> String: return k.get_meta("text"))


func _popisek() -> void:
	await _najed(Vector2(600, 600))
	hud.popisek("Postel", Vector2(600, 600))
	await _cekej(3)
	_over("popisek je vidět", _u("Popisek").visible)
	await _klik(Vector2(600, 600))
	_ceka("popisek nebrání kliknutí", [], ["mys 1"])
	await _najed(Vector2(300, 150))
	_over("nad kartou se schová", not _u("Popisek").visible)
	await _najed(Vector2(600, 600))
	_over("a vrátí se", _u("Popisek").visible)
	hud.popisek("", Vector2.ZERO)
	await _cekej(2)
	_over("prázdný text ho schová", not _u("Popisek").visible)


func _napoveda() -> void:
	var n := _u("Napoveda")
	hud.napoveda_ovladani(true)
	await create_timer(4.6).timeout
	_over("nápověda čeká na první krok", n.otevreno)
	await _klik(Vector2(960, 540))
	await create_timer(4.6).timeout
	_over("po prvním kroku zmizí", not n.otevreno)
	s.svet.clear()
	await _klavesa(KEY_F1)
	_over("F1 ji vrátí", n.otevreno)
	await _klavesa(KEY_W)
	await create_timer(4.6).timeout
	_over("vyvolaná nápověda sama nemizí", n.otevreno)
	_ceka("W propadne do bytu", [], ["klavesa W"])
	await _klavesa(KEY_F1)
	_over("F1 ji zavře", not n.otevreno)


func _znacky_a_h() -> void:
	hud.skryj_rozhovor()
	await _klavesa(KEY_E)
	_ceka("E s výzvou", ["promluvit"], [])
	await _klik(_stred("Znacky/Vyzva"))
	_ceka("klik na výzvu", ["promluvit"], [])
	hud.vyzva("")
	await _klavesa(KEY_E)
	_ceka("E bez výzvy propadne", [], ["klavesa E"])
	hud.vyzva("Otevřít dveře", Vector2(900, 500))
	await _cekej(2)
	_over("výzva stojí, kde má", _stred("Znacky/Vyzva").distance_to(Vector2(900, 500)) < 2.0)
	hud.vyzva("Otevřít dveře", Vector2(1700, 120))
	await _cekej(2)
	_over("výzva uhne kartě úkolu", not _u("Znacky/Vyzva").get_global_rect().intersects(_u("Ukol").get_global_rect()))
	await _klavesa(KEY_H)
	_over("H rozhraní schová", not hud.visible)
	await _klik(Vector2(300, 150))
	_ceka("skryté rozhraní nic nezachytí", [], ["mys 1"])
	s.volby_tri()
	_over("volba rozhraní vrátí", hud.visible)


# --- pomůcky ---

func _u(cesta: String) -> Control:
	return hud.get_node("Koren/" + cesta)


func _stred(cesta: String) -> Vector2:
	return _stred_uzlu(_u(cesta))


func _stred_uzlu(c: Control) -> Vector2:
	return c.get_global_rect().get_center()


func _over(co: String, ok: bool) -> void:
	pocet += 1
	if not ok:
		chyby += 1
	print("VSTUPY %s %s" % ["OK   " if ok else "CHYBA", co])


## Porovná, co od posledka přišlo jako signál a co propadlo do světa.
func _ceka(co: String, signaly: Array, svet: Array) -> void:
	var ok: bool = Array(s.signaly) == signaly and Array(s.svet) == svet
	_over(co if ok else "%s | čekáno %s %s, přišlo %s %s" % [co, signaly, svet, s.signaly, s.svet], ok)
	s.signaly.clear()
	s.svet.clear()


func _cekej(n: int) -> void:
	for i in n:
		await process_frame


func _xdotool(a: Array) -> void:
	OS.execute("xdotool", PackedStringArray(a.map(func(x: Variant) -> String: return str(x))))


func _klavesa(k: Key, snimku: int = 3) -> void:
	if pres_okno:
		_xdotool(["key", KLAVESY.get(k, OS.get_keycode_string(k))])
	else:
		for dolu: bool in [true, false]:
			var e := InputEventKey.new()
			e.keycode = k
			e.physical_keycode = k
			e.pressed = dolu
			Input.parse_input_event(e)
	await _cekej(snimku + (3 if pres_okno else 0))


## Bod je v souřadnicích rozhraní (1920×1080), okno může mít jinou velikost.
func _najed(bod: Vector2) -> void:
	var v_okne := root.get_screen_transform() * bod
	if pres_okno:
		_xdotool(["mousemove", roundi(v_okne.x), roundi(v_okne.y)])
	else:
		var e := InputEventMouseMotion.new()
		e.position = v_okne
		e.global_position = v_okne
		Input.parse_input_event(e)
	await _cekej(6 if pres_okno else 3)


func _klik(bod: Vector2, tlacitko: MouseButton = MOUSE_BUTTON_LEFT, snimku: int = 3) -> void:
	await _najed(bod)
	var v_okne := root.get_screen_transform() * bod
	if pres_okno:
		# X11 čísluje prostřední a pravé tlačítko obráceně než Godot.
		_xdotool(["click", {MOUSE_BUTTON_RIGHT: 3}.get(tlacitko, tlacitko)])
	else:
		for dolu: bool in [true, false]:
			var e := InputEventMouseButton.new()
			e.button_index = tlacitko
			e.pressed = dolu
			e.position = v_okne
			e.global_position = v_okne
			Input.parse_input_event(e)
	await _cekej(snimku + (3 if pres_okno else 0))
