class_name Pocitac
extends CanvasLayer
## Obrazovka počítače: pracovní plocha, na které běží terminálová hra. Pravidla hry počítá Node, sem chodí jen stav k nakreslení.

signal zavreno
## Hráč chce jít spát. Počítač se zavře, spánek řeší byt.
signal chce_spat
## Stisk klávesy do terminálu nebo editoru, podle něj postava píše.
signal napsano

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")
const Okno := preload("res://pocitac/okno.gd")
const Terminal := preload("res://pocitac/terminal.gd")
const Mise := preload("res://pocitac/mise.gd")
const Prubeh := preload("res://pocitac/prubeh.gd")
const Mapa := preload("res://pocitac/mapa.gd")
const Chat := preload("res://pocitac/chat.gd")
const Editor := preload("res://pocitac/editor.gd")
const Strom := preload("res://pocitac/strom.gd")
const Zalozky := preload("res://pocitac/zalozky.gd")

## Od obrazovky počítače k okraji obrazu. Rozměry platí pro plátno 1920×1080, jiná rozlišení ho celé zvětší nebo zmenší.
const OKRAJ := Vector2(30, 26)
## Tak je obrazovka široká v poměru 16:9. Na širším monitoru roste a sloupec s misí s ní.
const ZAKLAD_S := 1860.0
## Ještě širší řádky se čtou špatně, zbytek monitoru proto zůstane tmavý.
const NEJVIC_S := 2400.0
const PRITMI := Color(0.01, 0.014, 0.02, 0.9)
const RAM := 12.0
const MEZERA := 14.0
const LISTA := 58.0
const CISLA := 68.0
const PRAVY_S := 582.0
const CHAT_V := 268.0
## V úvodu mise stojí vedle zadání jen terminál, tak je širší.
const PRAVY_UVOD_S := 780.0

const ZALOZKY: Array[Array] = [["provoz", "Provoz"], ["strom", "Strom"], ["inventar", "Inventář"], ["reporty", "Noční reporty"]]
const OZNAMENI := {"step": "Hotovo", "mission": "Mise splněná", "star": "Hvězda", "skill": "Nová dovednost"}

var most: Most: set = _nastav_most
var je_otevreny := false

var _stav: Dictionary = {}
var _zalozka := "provoz"
var _tema_stromu := "linux"
var _kde := ""
## Zavřený počítač se nepřekresluje, dožene to při otevření.
var _zastarale := false
var _spadl := ""

var _koren := Control.new()
## Obrazovka počítače uprostřed obrazu, všechno ostatní leží v ní.
var _obrazovka := Control.new()
var _plocha := Control.new()
var _hodiny := Vzhled.napis("", "Podnadpis", false)
var _spat: Button
var _cisla: Dictionary[String, Label] = {}
var _tlacitka: Dictionary[String, Button] = {}
var _okna: Dictionary[String, Okno] = {}
var _terminal := Terminal.new()
var _mise := Mise.new()
var _mapa := Mapa.new()
var _chat := Chat.new()
var _editor := Editor.new()
var _dialog := Control.new()
var _prubeh := Prubeh.new()
var _cisla_sklo := Sklo.new(14.0)
var _cisla_radek := Vzhled.radek(0)
var _prolinani: Tween


func _init() -> void:
	layer = 10
	visible = false


func _ready() -> void:
	_koren.theme = Vzhled.tema()
	_koren.set_anchors_preset(Control.PRESET_FULL_RECT)
	_koren.mouse_filter = Control.MOUSE_FILTER_STOP
	_koren.mouse_force_pass_scroll_events = false  # kolečko by jinak přiblížilo kameru v bytě
	_koren.draw.connect(func() -> void:
		_koren.draw_rect(Rect2(Vector2.ZERO, _koren.size), PRITMI)
		_koren.draw_style_box(_ramecek_monitoru(), _obrazovka.get_rect().grow(RAM)))
	add_child(_koren)
	_obrazovka.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_koren.add_child(_obrazovka)
	var tapeta := ColorRect.new()
	tapeta.material = ShaderMaterial.new()
	(tapeta.material as ShaderMaterial).shader = preload("res://pocitac/plocha.gdshader")
	tapeta.resized.connect(func() -> void: (tapeta.material as ShaderMaterial).set_shader_parameter("velikost", tapeta.size))
	_vloz(_obrazovka, tapeta)
	_vloz(_obrazovka, _plocha)
	_plocha.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_plocha.visible = false  # než hra poprvé odpoví, není co kreslit
	_postav_listu()
	_postav_cisla()
	_postav_okna()
	for vrstva: Control in [_editor, _dialog]: _vloz(_obrazovka, vrstva)
	_dialog.visible = false
	_editor.visibility_changed.connect(_zamkni_plochu)
	_dialog.visibility_changed.connect(_zamkni_plochu)
	_editor.dotaz.connect(_posli)
	_koren.resized.connect(_na_velikost)
	_na_velikost()
	if most and not most.stav.is_empty(): _zmena(most.stav)


## Přes celého rodiče, i když se změní.
static func _vloz(kam: Control, co: Control) -> void:
	kam.add_child(co)
	co.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)


## Vystředí obrazovku a přeskládá ji. Volá se i za běhu, když se změní velikost okna.
func _na_velikost() -> void:
	_obrazovka.size = Vector2(minf(_koren.size.x - 2.0 * OKRAJ.x, NEJVIC_S), _koren.size.y - 2.0 * OKRAJ.y)
	_obrazovka.position = ((_koren.size - _obrazovka.size) * 0.5).round()
	_koren.queue_redraw()
	if _stav: _rozloz()


static func _ramecek_monitoru() -> StyleBoxFlat:
	var s := Vzhled.ramecek(Color("0a0c0f"), Color(0.82, 0.88, 0.95, 0.16), 16, Vector2.ZERO, 1)
	s.shadow_color = Color(0, 0, 0, 0.55)
	s.shadow_size = 40
	return s


# ---------------------------------------------------------------- rozhraní pro hlavní scénu

func otevri() -> void:
	if je_otevreny: return
	je_otevreny = true
	visible = true
	_prolni(0.0, 1.0, 0.22)
	if _zastarale: _prekresli()
	if most and most.bezi:
		_posli({"co": "stav"})  # srovná hodiny serverů s bytem
		_vrat_fokus()
	else: _ukaz_pad(_spadl if _spadl else "Terminálová hra neběží.")


func zavri() -> void:
	if not je_otevreny: return
	je_otevreny = false
	var drzi := get_viewport().gui_get_focus_owner()
	if drzi and _koren.is_ancestor_of(drzi): drzi.release_focus()
	_prolni(_koren.modulate.a, 0.0, 0.16)
	_prolinani.tween_callback(hide)
	zavreno.emit()


func nastav_hodiny(text: String) -> void:
	_hodiny.text = text


## Co ukázat na monitoru v bytě: posledních pár řádků terminálu, výzva a server.
func nahled() -> Dictionary:
	if _stav.is_empty(): return {"server": "", "radky": [], "vyzva": "", "drzi": false}
	var t: Dictionary = _stav.terminal
	var radky: Array[Dictionary] = []
	for i in range(maxi(0, t.radky.size() - 14), t.radky.size()):
		var r: Dictionary = t.radky[i]
		for cast: Dictionary in r.casti: radky.append({"text": (_text_vyzvy(r.vyzva) if r.vyzva else "") + cast.text, "ton": cast.ton})
	return {"server": t.server, "radky": radky.slice(-14), "vyzva": t.otazka if t.otazka else _text_vyzvy(t.vyzva) if t.vyzva else "", "drzi": t.rezim == "app"}


static func _text_vyzvy(v: Dictionary) -> String:
	return "%s@%s:%s$ " % [v.user, v.host, v.place]


# ---------------------------------------------------------------- spojení s hrou

func _nastav_most(m: Most) -> void:
	most = m
	most.zmena.connect(_zmena)
	most.udalosti.connect(_udalosti)
	most.spadlo.connect(func(duvod: String) -> void:
		_spadl = duvod
		if je_otevreny: _ukaz_pad(duvod))
	if is_node_ready() and not most.stav.is_empty(): _zmena(most.stav)


func _posli(dotaz: Dictionary, zpet := Callable()) -> void:
	most.posli(dotaz, func(o: Dictionary) -> void:
		if not o.ok and most.bezi: _prubeh.oznam("Tohle se nepovedlo", o.chyba, true)
		# Terminál si odmítnutý řádek vysvětlí sám, u tlačítek by se jinak nestalo vůbec nic.
		elif o.get("odmitnuto", false) and dotaz.co != "radek": _prubeh.oznam("Tohle teď nejde", "Úkol se mezitím posunul, nebo na to firma nemá peníze.", true)
		if zpet.is_valid(): zpet.call(o)
		if je_otevreny and dotaz.co not in ["stav", "dopln", "pohled"]: _vrat_fokus())


## Příkaz spat se nesmí dostat až do hry: noc by proběhla, i když postava sedí u stolu.
func _z_terminalu(dotaz: Dictionary, zpet: Callable) -> void:
	if dotaz.co == "radek" and _stav.muze_spat and _je_spat(dotaz.text):
		if zpet.is_valid(): zpet.call({"ok": true})
		_jdi_spat()
	else: _posli(dotaz, zpet)


static func _je_spat(text: String) -> bool:
	for cast in text.replace("&", ";").replace("|", ";").replace("\n", ";").split(";"):
		if cast.strip_edges().get_slice(" ", 0) == "spat": return true
	return false


func _jdi_spat() -> void:
	zavri()
	chce_spat.emit()


func _zmena(stav: Dictionary) -> void:
	_stav = stav
	_spadl = ""
	if je_otevreny: _prekresli()
	else: _zastarale = true


func _udalosti(seznam: Array) -> void:
	for u: Dictionary in seznam:
		if OZNAMENI.has(u.type): _prubeh.oznam(OZNAMENI[u.type], u.title)


func _ukaz_pad(duvod: String) -> void:
	_otevri_dialog("Počítač se zasekl", "%s Postup je uložený, stačí ji pustit znovu." % duvod, [["Zkusit znovu", _zkus_znovu, "Hlavni"], ["Vstát od počítače", zavri, ""]], 0)


func _zkus_znovu() -> void:
	_zavri_dialog()
	most.znovu()
	_vrat_fokus()


# ---------------------------------------------------------------- stavba plochy

func _postav_listu() -> void:
	var sklo := Sklo.new(0.0)
	sklo.nastav_parametr("nadech", Color(0.045, 0.058, 0.075, 0.9))
	sklo.nastav_parametr("stin", 0.0)
	var r := Vzhled.radek(8)
	for prvek: Control in [sklo, r]:
		_plocha.add_child(prvek)
		prvek.set_anchors_preset(Control.PRESET_TOP_WIDE)
		prvek.offset_bottom = LISTA
	r.offset_left = MEZERA + 4
	r.offset_right = -MEZERA
	var sipka := Vzhled.napis(">_", "Znacka", false)
	sipka.add_theme_font_size_override("font_size", 23)
	r.add_child(sipka)
	var nazev := Vzhled.napis("PRODUCTION", "Znacka", false)
	nazev.add_theme_font_size_override("font_size", 23)
	nazev.add_theme_color_override("font_color", Styl.TEXT)
	r.add_child(nazev)
	r.add_child(_mezera(18))
	var skupina := ButtonGroup.new()
	for z in ZALOZKY:
		var b := Vzhled.tlacitko(z[1], _otevri_zalozku.bind(z[0]), "Zalozka")
		b.toggle_mode = true
		b.button_group = skupina
		b.tooltip_text = "F%d" % (ZALOZKY.find(z) + 1)
		b.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		r.add_child(b)
		_tlacitka[z[0]] = b
	_tlacitka["provoz"].button_pressed = true
	var vypln := _mezera(0)
	vypln.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	r.add_child(vypln)
	_spat = Vzhled.tlacitko("Jdu spát", _jdi_spat)
	for prvek: Control in [Vzhled.tlacitko("Začít znovu", _zeptej_se_na_zacatek, "Zalozka"), _spat, _mezera(8), _hodiny, _mezera(8), Vzhled.tlacitko("Vstát od počítače (Esc)", zavri)]:
		prvek.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		r.add_child(prvek)


static func _mezera(sirka: float) -> Control:
	var m := Control.new()
	m.custom_minimum_size.x = sirka
	m.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return m


func _postav_cisla() -> void:
	_cisla_sklo.nastav_parametr("nadech", Color(0.055, 0.071, 0.09, 0.88))
	for prvek: Control in [_cisla_sklo, _cisla_radek, _prubeh]: _plocha.add_child(prvek)
	for nazev: String in ["Hráči", "Spokojenost", "Odezva", "Peníze firmy", "Ruční práce", "Den"]:
		var v := Vzhled.sloupec(-3)
		if nazev == "Hráči": v.size_flags_stretch_ratio = 1.4
		if nazev == "Den": v.size_flags_stretch_ratio = 0.5
		v.add_child(Vzhled.napis(nazev, "Drobny", false))
		var hodnota := Vzhled.napis("–", "", false)
		hodnota.add_theme_font_override("font", Styl.tucne())
		hodnota.add_theme_font_size_override("font_size", 25)
		v.add_child(hodnota)
		_cisla_radek.add_child(v)
		_cisla[nazev] = hodnota


func _postav_okna() -> void:
	# Pořadí ve stromu je i pořadí pro tabulátor: z terminálu se jde nejdřív na misi, pak na mapu a na lištu.
	_okna["terminal"] = Okno.new("terminál", "Tab doplní   ↑↓ historie   Ctrl+C přeruší", 14)
	_okna["mise"] = Okno.new("mise", "", 10)
	_okna["mapa"] = Okno.new("mapa provozu", "klikni na server a připrav si přihlášení", 14)
	_okna["chat"] = Okno.new("#krypta-online", "", 14)
	_okna["zalozka"] = Okno.new("", "", 14)
	_okna["terminal"].obsah.add_child(_terminal)
	_okna["mise"].obsah.add_child(_mise)
	_okna["mapa"].obsah.add_child(_mapa)
	_okna["chat"].obsah.add_child(_chat)
	for okno: Okno in _okna.values(): _plocha.add_child(okno)
	_terminal.posli = _z_terminalu
	_terminal.zkopirovano.connect(_prubeh.oznam.bind("Schránka", "Označený text je zkopírovaný."))
	_mise.prikaz.connect(_posli)
	_mise.vloz.connect(_terminal.vloz)
	_mise.spat.connect(_jdi_spat)
	_mapa.server.connect(_prihlas_na)


func _rozloz() -> void:
	var provoz := _zalozka == "provoz"
	var uvod: bool = _stav.mise.faze == "intro"
	var plocha := _obrazovka.size
	var pravy := roundf((PRAVY_UVOD_S if uvod else PRAVY_S) * plocha.x / ZAKLAD_S)
	var levy := plocha.x - 3.0 * MEZERA - pravy
	var cisla := Rect2(MEZERA, LISTA + MEZERA, levy, CISLA)
	_cisla_sklo.umisti(cisla)
	_cisla_radek.position = cisla.position + Vector2(18, 8)
	_cisla_radek.size = cisla.size - Vector2(36, 16)
	_prubeh.position = Vector2(cisla.end.x + MEZERA, cisla.position.y)
	_prubeh.size = Vector2(pravy, CISLA)

	var y := cisla.end.y + MEZERA
	var vyska := plocha.y - y - MEZERA
	for id: String in _okna: _okna[id].visible = provoz != (id == "zalozka") and not (uvod and id in ["mapa", "chat"])
	_okna["zalozka"].umisti(Rect2(MEZERA, y, plocha.x - 2.0 * MEZERA, vyska))
	if uvod:
		_okna["mise"].umisti(Rect2(MEZERA, y, levy, vyska))
		_okna["terminal"].umisti(Rect2(2.0 * MEZERA + levy, y, pravy, vyska))
		return
	var mapa := Mapa.vyska(_stav.sit) + Okno.HLAVA + 28.0
	_okna["mapa"].umisti(Rect2(MEZERA, y, levy, mapa))
	_okna["terminal"].umisti(Rect2(MEZERA, y + mapa + MEZERA, levy, vyska - mapa - MEZERA))
	_okna["mise"].umisti(Rect2(2.0 * MEZERA + levy, y, pravy, vyska - CHAT_V - MEZERA))
	_okna["chat"].umisti(Rect2(2.0 * MEZERA + levy, y + vyska - CHAT_V, pravy, CHAT_V))


# ---------------------------------------------------------------- překreslení

func _prekresli() -> void:
	_zastarale = false
	_plocha.visible = true
	var kde := "%s.%s" % [_stav.mise.faze == "intro", _stav.mise.get("id")]
	if kde != _kde: _vyber_zalozku("provoz")
	_kde = kde
	_rozloz()
	_prepis_cisla()
	_spat.disabled = not _stav.muze_spat
	_spat.tooltip_text = "Noc proběhne bez tebe" if _stav.muze_spat else "Odemkne se po první misi"
	var t: Dictionary = _stav.terminal
	_okna["terminal"].titulek.text = "%s: hra běží na popředí" % t.server if t.rezim == "app" else "terminál: %s" % t.server
	_terminal.nastav(t)
	_mise.nastav(_stav.mise, _stav.penize)
	_prubeh.nastav(_stav.mise)
	_mapa.nastav(_stav.sit)
	_chat.nastav(_stav.zpravy)
	_editor.nastav(_stav.editor)


func _prepis_cisla() -> void:
	var sit: Dictionary = _stav.sit
	_cislo("Hráči", "%s / %s" % [Vzhled.cislo(sit.hraci), Vzhled.cislo(sit.poptavka)] if sit.poptavka else "0", sit.ceka > 0)
	_cislo("Spokojenost", "–" if _stav.spokojenost == null else "%d %%" % _stav.spokojenost, _stav.spokojenost != null and _stav.spokojenost < 60)
	_cislo("Odezva", "–" if _stav.odezva == null else "%s ms" % Vzhled.cislo(_stav.odezva), _stav.odezva != null and _stav.odezva > 500)
	_cislo("Peníze firmy", ("−$" if _stav.penize < 0 else "$") + Vzhled.cislo(absf(_stav.penize)), _stav.penize < 0)
	_cislo("Ruční práce", "%s×" % Vzhled.cislo(_stav.prace), false)
	_cislo("Den", Vzhled.cislo(_stav.den), false)


func _cislo(nazev: String, text: String, spatne: bool) -> void:
	_cisla[nazev].text = text
	_cisla[nazev].add_theme_color_override("font_color", Vzhled.CHYBA if spatne else Styl.TEXT)


func _prihlas_na(jmeno: String) -> void:
	var tady: String = _stav.terminal.server
	if tady == jmeno: _terminal.vezmi_fokus()
	else: _terminal.vloz("ssh " + jmeno if tady == "notebook" else "exit")


# ---------------------------------------------------------------- záložky

func _vyber_zalozku(id: String) -> void:
	_zalozka = id
	_tlacitka[id].button_pressed = true


func _otevri_zalozku(id: String) -> void:
	_vyber_zalozku(id)
	_rozloz()
	if id == "provoz":
		_vrat_fokus()
		return
	_posli({"co": "pohled", "jaky": id}, func(o: Dictionary) -> void:
		if not o.ok or _zalozka != id: return
		var okno := _okna["zalozka"]
		Vzhled.smaz_deti(okno.obsah)
		okno.titulek.text = ZALOZKY.filter(func(z: Array) -> bool: return z[0] == id)[0][1].to_lower()
		match id:
			"strom":
				var strom := Strom.new(o.zalozka, _tema_stromu)
				strom.tree_exiting.connect(func() -> void: _tema_stromu = strom.vybrano())
				okno.obsah.add_child(strom)
				strom.vezmi_fokus()
			"inventar": okno.obsah.add_child(Zalozky.inventar(o.zalozka, _zkopiruj))
			"reporty": okno.obsah.add_child(Zalozky.reporty(o.zalozka))
		if id != "strom":
			var prvni := okno.obsah.find_next_valid_focus()
			if prvni and okno.is_ancestor_of(prvni): prvni.grab_focus()
			else: _tlacitka[id].grab_focus())


func _zkopiruj(text: String, nazev: String) -> void:
	DisplayServer.clipboard_set(text)
	_prubeh.oznam("Schránka", "Soubor %s je zkopírovaný." % nazev)


# ---------------------------------------------------------------- dialogy

func _zeptej_se_na_zacatek() -> void:
	var volby: Array = [["Nic, hraju dál", _zavri_dialog, ""]]
	if _stav.get("jde_vratit", false): volby.append(["Tuhle misi od začátku", _zacni.bind("od_zacatku_mise"), ""])
	volby.append(["Smazat a začít od nuly", _zacni.bind("nova_hra"), "Nebezpecne"])
	_otevri_dialog("Začít znovu?", "Můžeš se vrátit na začátek téhle mise, nebo smazat celý postup i s inventářem a hvězdami. Byt a peněženka zůstanou, jak jsou.", volby, 0)


func _zacni(co: String) -> void:
	_zavri_dialog()
	_prubeh.zahod()
	_kde = ""  # i stejná mise má skočit zpátky na provoz
	_posli({"co": co})


func _otevri_dialog(nadpis: String, text: String, volby: Array, fokus: int) -> void:
	Vzhled.smaz_deti(_dialog)
	var stmivac := ColorRect.new()
	stmivac.color = Color(0.02, 0.03, 0.045, 0.72)
	_vloz(_dialog, stmivac)
	var stred := CenterContainer.new()
	_vloz(_dialog, stred)
	var karta := PanelContainer.new()
	karta.add_theme_stylebox_override("panel", Vzhled.ramecek(Color("10161d"), Color(0.82, 0.88, 0.95, 0.24), 16, Vector2(30, 26), 1))
	karta.custom_minimum_size.x = 780
	stred.add_child(karta)
	var v := Vzhled.sloupec(16)
	karta.add_child(v)
	v.add_child(Vzhled.napis(nadpis, "Nadpis"))
	v.add_child(Vzhled.napis(text, "Tlumeny"))
	var r := Vzhled.radek(12)
	v.add_child(r)
	for volba: Array in volby: r.add_child(Vzhled.tlacitko(volba[0], volba[1], volba[2]))
	_dialog.visible = true
	(r.get_child(fokus) as Button).grab_focus()


func _zavri_dialog() -> void:
	_dialog.visible = false
	_vrat_fokus()


## Pod otevřeným editorem nebo dialogem nesmí jít nic zmáčknout ani myší, ani tabulátorem.
func _zamkni_plochu() -> void:
	_plocha.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_DISABLED if _editor.visible or _dialog.visible else Control.FOCUS_BEHAVIOR_INHERITED
	_editor.focus_behavior_recursive = Control.FOCUS_BEHAVIOR_DISABLED if _dialog.visible else Control.FOCUS_BEHAVIOR_INHERITED


func _prolni(z: float, na: float, cas: float) -> void:
	if _prolinani: _prolinani.kill()
	_koren.modulate.a = z
	_prolinani = create_tween()
	_prolinani.tween_property(_koren, "modulate:a", na, cas)


# ---------------------------------------------------------------- klávesnice

## Po každé akci píše hráč zase do terminálu, pokud zrovna není v editoru, dialogu nebo jiné záložce.
func _vrat_fokus() -> void:
	if not je_otevreny or _dialog.visible: return
	if _editor.visible: _editor.vezmi_fokus()
	elif _zalozka == "provoz": _terminal.vezmi_fokus()


func _input(e: InputEvent) -> void:
	if not je_otevreny: return
	var mys := e as InputEventMouseButton
	if mys and mys.button_index == MOUSE_BUTTON_LEFT:
		if mys.pressed: _zrus_oznaceni()
		else: _po_kliknuti.call_deferred()
	var k := e as InputEventKey
	if k and k.pressed and get_viewport().gui_get_focus_owner() is TextEdit: napsano.emit()


func _zrus_oznaceni() -> void:
	for r: RichTextLabel in get_tree().get_nodes_in_group(Vzhled.OZNACITELNE): r.deselect()


## Kliknutí na tlačítko mu nechá fokus, takže další napsaný znak by se ztratil.
func _po_kliknuti() -> void:
	if not get_viewport().gui_get_focus_owner() is TextEdit: _vrat_fokus()


## Sem dojde jen to, co nikdo na ploše nevzal. Běží dřív než _unhandled_*, takže hra za počítačem nedostane ani klávesu.
func _shortcut_input(e: InputEvent) -> void:
	if not je_otevreny: return
	get_viewport().set_input_as_handled()
	var k := e as InputEventKey
	if k == null or not k.pressed: return
	if k.keycode == KEY_ESCAPE:
		if not k.echo: _o_krok_zpet()
		return
	if _dialog.visible or _editor.visible or _stav.is_empty(): return
	if k.keycode >= KEY_F1 and k.keycode < KEY_F1 + ZALOZKY.size(): _otevri_zalozku(ZALOZKY[k.keycode - KEY_F1][0])
	elif _zalozka == "provoz" and k.unicode >= 32 and not k.ctrl_pressed and not k.alt_pressed: _terminal.pripis(char(k.unicode))


## Esc nejdřív zavře to, co je otevřené uvnitř, a teprve pak vstane od počítače.
func _o_krok_zpet() -> void:
	if _dialog.visible:
		if most.bezi: _zavri_dialog()
		else: zavri()
	elif _editor.visible: _editor.odejdi()
	elif _zalozka != "provoz": _otevri_zalozku("provoz")
	elif not _terminal.ma_fokus(): _terminal.vezmi_fokus()
	elif not _terminal.zavri_nabidku(): zavri()
