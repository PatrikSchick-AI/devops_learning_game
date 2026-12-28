extends Control
## Editor souborů, který otevírá příkaz nano. Leží přes celou plochu a dokud je otevřený, nic pod ním nereaguje.

signal dotaz(d: Dictionary, zpet: Callable)

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")
const Okno := preload("res://pocitac/okno.gd")

const SIRKA := 1240.0
const VYSKA := 860.0

## Kde editor leží. Prázdné místo je uprostřed celé plochy, v kurzu zakryje jen terminál, ať jde vedle číst výklad.
var misto := Rect2():
	set(kde):
		misto = kde
		_rozmisti()

var _soubor: Dictionary = {}
var _stmivac := ColorRect.new()
var _okno: Okno
var _text := TextEdit.new()
var _stav := Vzhled.napis("", "", false)
var _reseni: Button
var _uloz: Button
var _otazka := Vzhled.radek(14)


func _ready() -> void:
	visible = false
	_stmivac.color = Color(0.02, 0.03, 0.045, 0.72)
	add_child(_stmivac)
	_okno = Okno.new("", " ", 0)
	add_child(_okno)
	resized.connect(_rozmisti)

	var v := Vzhled.sloupec(0)
	var okraj := MarginContainer.new()
	for strana in ["left", "right", "top"]: okraj.add_theme_constant_override("margin_" + strana, 14)
	okraj.size_flags_vertical = SIZE_EXPAND_FILL
	_text.size_flags_vertical = SIZE_EXPAND_FILL
	_text.context_menu_enabled = false
	_text.emoji_menu_enabled = false
	_text.caret_blink = true
	_text.accessibility_name = "Obsah souboru"
	_text.gui_input.connect(_klavesa)
	_text.text_changed.connect(func() -> void: _otazka.visible = false)
	okraj.add_child(_text)
	v.add_child(okraj)

	_otazka.add_child(Vzhled.napis("Máš neuložené změny.", "", false))
	_otazka.add_child(Vzhled.tlacitko("Uložit a zavřít", _uloz_soubor.bind(true), "Hlavni"))
	_otazka.add_child(Vzhled.tlacitko("Zahodit", _zavri))
	_otazka.add_child(Vzhled.tlacitko("Psát dál", _pis_dal))
	var pas := MarginContainer.new()
	for strana in ["left", "right", "bottom", "top"]: pas.add_theme_constant_override("margin_" + strana, 14)
	var pata := Vzhled.sloupec(12)
	pas.add_child(pata)
	pata.add_child(_otazka)
	var dole := Vzhled.radek(12)
	_stav.size_flags_horizontal = SIZE_EXPAND_FILL
	_stav.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	dole.add_child(_stav)
	_reseni = Vzhled.tlacitko("Vložit řešení z nápovědy", _vloz_reseni)
	dole.add_child(_reseni)
	dole.add_child(Vzhled.tlacitko("Zavřít", odejdi))
	_uloz = Vzhled.tlacitko("Uložit", _uloz_soubor.bind(false), "Hlavni")
	dole.add_child(_uloz)
	pata.add_child(dole)
	v.add_child(pas)
	_okno.obsah.add_child(v)


func _rozmisti() -> void:
	if not _okno: return
	var vedle := misto.has_area()
	_okno.umisti(misto if vedle else Rect2((size - Vector2(SIRKA, VYSKA)) * 0.5, Vector2(SIRKA, VYSKA)))
	# Lišta nahoře zůstane pod zámkem i v kurzu, přepnutí jinam by zahodilo rozepsaný text.
	_stmivac.size = Vector2(size.x, misto.position.y) if vedle else size
	mouse_filter = MOUSE_FILTER_IGNORE if vedle else MOUSE_FILTER_STOP


## Dostává stav.editor. Rozepsaný text přežije každou odpověď hry, načítá se jen při otevření jiného souboru.
func nastav(soubor: Variant) -> void:
	if soubor == null:
		visible = false
		_soubor = {}
		return
	var jiny: bool = not visible or soubor.cesta != _soubor.cesta or soubor.server != _soubor.server
	_soubor = soubor
	if not jiny: return
	visible = true
	_okno.titulek.text = "%s:%s" % [soubor.server, soubor.cesta]
	_okno.poznamka.text = "Ctrl+X nebo Esc zavře" if soubor.jen_cist else "Ctrl+S uloží, Ctrl+X nebo Esc zavře, Tab vloží mezery, Shift+Tab jde na tlačítka"
	_text.text = soubor.obsah
	_text.editable = not soubor.jen_cist
	_text.clear_undo_history()
	_text.set_caret_line(0)
	_text.set_caret_column(0)
	_text.scroll_vertical = 0
	_otazka.visible = false
	_reseni.visible = soubor.reseni != null
	_reseni.text = soubor.get("vloz", "Vložit řešení z nápovědy")
	_uloz.visible = not soubor.jen_cist
	_rekni("Jen pro čtení. Na úpravu potřebuješ sudo nano." if soubor.jen_cist else "Nový soubor." if soubor.novy else "", soubor.jen_cist)
	vezmi_fokus()


func vezmi_fokus() -> void:
	if _otazka.visible: (_otazka.get_child(1) as Button).grab_focus()
	else: _text.grab_focus()


func _rekni(text: String, spatne := false) -> void:
	_stav.text = text
	_stav.add_theme_color_override("font_color", Styl.CHYBA if spatne else Styl.MATA)


func _zmeneno() -> bool:
	return not _soubor.jen_cist and _text.text.trim_suffix("\n") != (_soubor.obsah as String).trim_suffix("\n")


## Zavře editor, nebo se nejdřív zeptá na neuložené změny.
func odejdi() -> void:
	if _otazka.visible: _pis_dal()
	elif _zmeneno():
		_otazka.visible = true
		vezmi_fokus()
	else: _zavri()


func _pis_dal() -> void:
	_otazka.visible = false
	vezmi_fokus()


func _zavri() -> void:
	dotaz.emit({"co": "zavri_editor"}, Callable())


func _uloz_soubor(a_zavri: bool) -> void:
	if _soubor.jen_cist: return
	_otazka.visible = false
	dotaz.emit({"co": "uloz_soubor", "text": _text.text}, func(o: Dictionary) -> void:
		var chyba: Variant = o.chyba_souboru if o.ok else o.chyba
		_rekni(chyba if chyba else "Uloženo.", chyba != null)
		if a_zavri and chyba == null: _zavri()
		else: vezmi_fokus())


func _vloz_reseni() -> void:
	# Jako psaní, ne výměna celého textu, ať to jde vzít zpátky přes Ctrl+Z.
	_text.select_all()
	_text.insert_text_at_caret(_soubor.reseni)
	_rekni("Vloženo. Přečti si to a pak ulož.")
	vezmi_fokus()


func _klavesa(e: InputEvent) -> void:
	var k := e as InputEventKey
	if k == null or not k.pressed: return
	var ctrl := k.ctrl_pressed and not k.alt_pressed and not k.meta_pressed
	match k.keycode:
		KEY_S, KEY_O when ctrl: _uloz_soubor(false)
		KEY_X when ctrl and not _text.has_selection(): odejdi()
		KEY_TAB when not k.shift_pressed and not k.ctrl_pressed:
			if _text.editable: _text.insert_text_at_caret("  ")
		KEY_TAB when k.shift_pressed: _text.find_prev_valid_focus().grab_focus()
		_: return
	_text.accept_event()
