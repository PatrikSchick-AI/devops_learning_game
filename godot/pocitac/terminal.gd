extends Control
## Terminál: výstup, příkazový řádek, historie, doplňování a klávesové zkratky.
## Řádek s výzvou stojí hned pod výstupem a teprve plné okno ho drží dole, jako ve skutečném terminálu.

signal zkopirovano

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const PISMO := 18
## Vstup delší než tohle už jede ve vlastním posuvníku, aby nevytlačil výstup.
const NEJVIC_RADKU := 8
## Hra posílá jen posledních pár set řádků. Starší zůstávají na obrazovce, dokud jich není moc.
const NEJVIC_ODSTAVCU := 6000

## Kam posílat dotazy: func(dotaz: Dictionary, zpet: Callable).
var posli: Callable

var _log := Vzhled.oznacitelny()
var _vyzva := RichTextLabel.new()
var _vstup := TextEdit.new()
var _rada := Vzhled.napis("", "Drobny")

var _stav := {"radky": [], "historie": [], "rezim": null, "rada": "", "server": "", "vyzva": null, "otazka": null, "tajne": false}
var _vypsane: Array = []
var _zpet := 0
var _rozepsane := ""
var _nabidka: Array = []
var _odmitnuto := false
## Rychlé psaní: další řádek smí odejít, až je jasné, jestli se terminál mezitím na něco nezeptal.
var _vyrizuje := false
var _fronta: Array[String] = []


func _ready() -> void:
	clip_contents = true
	mouse_default_cursor_shape = CURSOR_IBEAM
	_log.scroll_following = true
	_log.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_log.autowrap_trim_flags = 0
	_log.add_theme_font_override("normal_font", Vzhled.mono())
	_log.add_theme_font_size_override("normal_font_size", PISMO)
	add_child(_log)
	_vyzva.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
	_vyzva.autowrap_trim_flags = 0
	_vyzva.scroll_active = false
	_vyzva.mouse_filter = MOUSE_FILTER_IGNORE
	_vyzva.add_theme_font_override("normal_font", Vzhled.mono())
	_vyzva.add_theme_font_size_override("normal_font_size", PISMO)
	add_child(_vyzva)
	_vstup.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	_vstup.autowrap_mode = TextServer.AUTOWRAP_ARBITRARY
	_vstup.context_menu_enabled = false
	_vstup.emoji_menu_enabled = false
	_vstup.tab_input_mode = false
	_vstup.empty_selection_clipboard_enabled = false
	_vstup.caret_blink = true
	_vstup.accessibility_name = "Příkazový řádek"
	_vstup.gui_input.connect(_klavesa)
	_vstup.text_changed.connect(func() -> void:
		_nabidka = []
		_odmitnuto = false
		_srovnej())
	add_child(_vstup)
	_rada.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_rada)
	resized.connect(_srovnej)


# ---------------------------------------------------------------- co volá plocha

func nastav(stav: Dictionary) -> void:
	# Rozepsané heslo se nesmí odkrýt, když dotaz zmizí jinak než odpovědí. Po odpovědi už může být rozepsaný další příkaz.
	if _stav.tajne and not stav.tajne and not _vyrizuje: _nastav_vstup("")
	_stav = stav
	_vypis(stav.radky)
	_napis_vyzvu()
	# Heslo se píše naslepo, jako ve skutečném terminálu.
	for barva in ["font_color", "font_selected_color"]:
		if stav.tajne: _vstup.add_theme_color_override(barva, Color.TRANSPARENT)
		else: _vstup.remove_theme_color_override(barva)
	_srovnej()
	_dolu()


## Vloží příkaz do řádku. Spustí ho až hráč.
func vloz(text: String) -> void:
	_nastav_vstup(text)
	vezmi_fokus()


func vezmi_fokus() -> void:
	_vstup.grab_focus()


func ma_fokus() -> bool:
	return _vstup.has_focus()


## Znak napsaný, když měl fokus něco jiného.
func pripis(znak: String) -> void:
	vezmi_fokus()
	_vstup.insert_text_at_caret(znak)


## Vrací, jestli bylo co zavřít.
func zavri_nabidku() -> bool:
	var bylo := not _nabidka.is_empty()
	_nabidka = []
	_srovnej()
	return bylo


func posun(stranek: float) -> void:
	_log.get_v_scroll_bar().value += _log.size.y * 0.9 * stranek


# ---------------------------------------------------------------- výstup

func _vypis(radky: Array) -> void:
	# Hra posílá vždycky celý výstup. Připíše se jen to, co je nové, jinak by dlouhý výstup cukal.
	var od := _spolecne(radky)
	if od < 0 or _log.get_paragraph_count() > NEJVIC_ODSTAVCU:
		_log.clear()
		od = 0
		_vypsane = []
	for i in range(od, radky.size()):
		if i > 0: _log.add_text("\n")
		_pripis_radek(radky[i])
	_vypsane = radky


## Kolik prvních řádků už na obrazovce je, nebo -1, když nový výstup na ten vypsaný nenavazuje.
func _spolecne(radky: Array) -> int:
	if _vypsane.is_empty(): return 0
	for zahozeno in _vypsane.size():
		var zbytek := _vypsane.size() - zahozeno
		if zbytek <= radky.size() and _vypsane[zahozeno] == radky[0] and _vypsane.slice(zahozeno) == radky.slice(0, zbytek): return zbytek
	return -1


func _pripis_radek(radek: Dictionary) -> void:
	if radek.vyzva != null: _pripis_vyzvu(_log, radek.vyzva)
	var prvni := true
	for cast: Dictionary in radek.casti:
		if not prvni: _log.add_text("\n")
		prvni = false
		_log.push_color(Styl.TEXT if radek.druh == "cmd" or radek.druh == "ask" else Vzhled.FIALOVA if radek.druh == "note" else Vzhled.TONY.get(cast.ton, Styl.TEXT))
		_log.add_text(cast.text)
		_log.pop()


static func _pripis_vyzvu(kam: RichTextLabel, v: Dictionary) -> void:
	for cast: Array in [["%s@%s" % [v.user, v.host], Vzhled.MODRA if v.host == "notebook" else Styl.MATA], [":", Styl.TLUMENY], [v.place, Vzhled.FIALOVA], ["$ ", Styl.TLUMENY]]:
		kam.push_color(cast[1])
		kam.add_text(cast[0])
		kam.pop()


func _napis_vyzvu() -> void:
	_vyzva.clear()
	if _stav.otazka != null:
		_vyzva.push_color(Styl.TEXT)
		_vyzva.add_text(_stav.otazka)
		_vyzva.pop()
	elif _stav.vyzva != null: _pripis_vyzvu(_vyzva, _stav.vyzva)


func _srovnej() -> void:
	var mono := Vzhled.mono()
	var radek := float(_vstup.get_line_height())
	var vyzva := mono.get_string_size(_vyzva.get_parsed_text(), HORIZONTAL_ALIGNMENT_LEFT, -1, PISMO).x
	# Dlouhá výzva si vezme vlastní řádek, ať na psaní něco zbude.
	var vedle := vyzva <= size.x - 260.0
	_vyzva.size.x = ceilf(vyzva) + 2.0 if vedle else size.x
	_vyzva.size.y = radek if vedle else maxf(radek, _vyzva.get_content_height())
	_vstup.size.x = size.x - vyzva if vedle else size.x
	_vstup.size.y = radek * clampi(_vstup.get_total_visible_line_count(), 1, NEJVIC_RADKU)
	_rada.text = _text_rady()
	_rada.size = Vector2(size.x, 0)
	var rada := float(_rada.get_line_count() * _rada.get_line_height()) + 6.0
	var vstup := maxf(_vstup.size.y, _vyzva.size.y) if vedle else _vyzva.size.y + _vstup.size.y
	_log.size.x = size.x
	var obsah := float(_log.get_content_height()) if _log.get_total_character_count() else 0.0
	# Jen celé řádky, ať nahoře nekouká půlka textu.
	var vejde_se := floorf(maxf(0.0, size.y - vstup - rada) / radek) * radek
	_log.size.y = minf(obsah, vejde_se)
	_log.position = Vector2.ZERO
	_vyzva.position = Vector2(0, _log.size.y)
	_vstup.position = Vector2(vyzva, _log.size.y) if vedle else Vector2(0, _log.size.y + _vyzva.size.y)
	_rada.position = Vector2(0, _log.size.y + vstup + 4.0)
	_vyzva.modulate.a = 0.6 if _stav.rezim in ["app", "hold"] else 1.0


func _text_rady() -> String:
	if not _nabidka.is_empty(): return "   ".join(_nabidka.slice(0, 24)) + ("   …" if _nabidka.size() > 24 else "")
	return ("Tenhle příkaz by teď nikdo nepřečetl. " if _odmitnuto else "") + str(_stav.rada)


func _dolu() -> void:
	# Výška obsahu platí až po rozložení textu, proto na konci snímku.
	(func() -> void: _log.get_v_scroll_bar().value = _log.get_v_scroll_bar().max_value).call_deferred()


# ---------------------------------------------------------------- vstup

func _klavesa(e: InputEvent) -> void:
	var k := e as InputEventKey
	if k == null or not k.pressed: return
	var ctrl := k.ctrl_pressed and not k.alt_pressed and not k.meta_pressed
	var jeden_radek := _vstup.get_line_count() == 1 and _stav.rezim == null
	match k.keycode:
		KEY_ENTER, KEY_KP_ENTER:
			if k.shift_pressed: _vstup.insert_text_at_caret("\n")
			else: _odesli()
		KEY_UP when jeden_radek: _listuj(1)
		KEY_DOWN when jeden_radek: _listuj(-1)
		KEY_PAGEUP: posun(-1.0)
		KEY_PAGEDOWN: posun(1.0)
		KEY_TAB when not k.shift_pressed and _vstup.text and _stav.rezim == null: _dopln()
		KEY_C when ctrl: _ctrl_c(k.shift_pressed)
		KEY_V when ctrl: _vloz_schranku()
		KEY_INSERT when k.shift_pressed: _vloz_schranku()
		KEY_L when ctrl: posli.call({"co": "vycisti"}, Callable())
		KEY_D when ctrl:
			if _vstup.text.is_empty() and _stav.rezim == null: _spust("exit")
		_: return
	_vstup.accept_event()


func _nastav_vstup(text: String) -> void:
	_vstup.text = text
	_vstup.set_caret_line(_vstup.get_line_count() - 1)
	_vstup.set_caret_column(_vstup.get_line(_vstup.get_line_count() - 1).length())
	_nabidka = []
	_odmitnuto = false
	_srovnej()


func _odesli() -> void:
	var text := _vstup.text
	_zpet = 0
	_rozepsane = ""
	_nastav_vstup("")
	_fronta.append(text)
	_dalsi_z_fronty()


func _spust(text: String) -> void:
	_fronta.append(text)
	_dalsi_z_fronty()


func _dalsi_z_fronty() -> void:
	if _vyrizuje or _fronta.is_empty(): return
	_vyrizuje = true
	var text: String = _fronta.pop_front()
	posli.call({"co": "odpoved" if _stav.otazka != null else "radek", "text": text}, func(o: Dictionary) -> void:
		_vyrizuje = false
		if o.get("odmitnuto", false) or not o.ok:
			# Nepřečtený příkaz se vrátí do řádku, ať ho hráč nemusí psát znovu.
			if _vstup.text.is_empty(): _nastav_vstup(text)
			_odmitnuto = o.get("odmitnuto", false)
			_fronta.clear()
			_srovnej()
		_dalsi_z_fronty())


func _listuj(o_kolik: int) -> void:
	var historie: Array = _stav.historie
	if historie.is_empty(): return
	if _zpet == 0: _rozepsane = _vstup.text
	_zpet = clampi(_zpet + o_kolik, 0, historie.size())
	_nastav_vstup(historie[-_zpet] if _zpet else _rozepsane)


func _dopln() -> void:
	var text := _vstup.text
	posli.call({"co": "dopln", "text": text}, func(o: Dictionary) -> void:
		if not o.ok or _vstup.text != text: return
		_nastav_vstup(o.doplneni.line)
		_nabidka = o.doplneni.options
		_srovnej())


## Ctrl+C nejdřív kopíruje to, co je označené. Bez označení přeruší program, jako ve skutečném terminálu.
func _ctrl_c(jen_kopirovat: bool) -> void:
	if _vstup.has_selection():
		_vstup.copy()
		return
	for r: RichTextLabel in get_tree().get_nodes_in_group(Vzhled.OZNACITELNE):
		if r.is_visible_in_tree() and r.get_selected_text():
			DisplayServer.clipboard_set(r.get_selected_text())
			r.deselect()
			zkopirovano.emit()
			return
	if jen_kopirovat: return
	_fronta.clear()
	_zpet = 0
	_nastav_vstup("")
	posli.call({"co": "preruseni"}, Callable())


func _vloz_schranku() -> void:
	# Konec řádku na konci by jen přidal prázdný řádek. Víc řádků zůstane pohromadě a spustí je až Enter.
	_vstup.insert_text_at_caret(DisplayServer.clipboard_get().replace("\r\n", "\n").rstrip("\n"))
