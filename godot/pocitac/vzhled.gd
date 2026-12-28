extends RefCounted
## Vzhled plochy počítače: barvy, jednotné téma prvků a pomůcky na stavbu textů a tlačítek.
## Barvy a písma drží HUD, tady je jen to, co HUD nemá.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

const TMA := Color("0b0f14")
const MODRA := Color("8ccbf2")
const FIALOVA := Color("cba9f2")
const VLOZKA := Color(0.82, 0.88, 0.95, 0.065)
## Nejmenší písmo. Při 1280×720 se plocha zmenší na dvě třetiny, takže 17 vyjde na 11 bodů.
const DROBNE := 17
const BEZNE := 19

## Barva řádku terminálu podle `ton`, prázdný tón je obyčejný výstup.
const TONY := {"bad": Styl.CHYBA, "good": Styl.MATA, "changed": Styl.JANTAR, "head": MODRA, "": Color("cdd6df")}

## Texty, které jde označit myší. Ctrl+C je hledá podle téhle skupiny.
const OZNACITELNE := &"pocitac_oznacitelne"

static var _mono: Dictionary[int, FontVariation] = {}
static var _tema: Theme


## JetBrains Mono bez ligatur: && a => musí vypadat přesně tak, jak se píšou.
static func mono(vaha := 400) -> Font:
	if not _mono.has(vaha):
		var p := (Styl.pismo("jetbrains-mono", vaha) as FontVariation).duplicate() as FontVariation
		p.opentype_features = {TextServerManager.get_primary_interface().name_to_tag("calt"): 0}
		_mono[vaha] = p
	return _mono[vaha]


static func ramecek(vypln: Color, obrys := Color.TRANSPARENT, polomer := 9, okraje := Vector2(14, 8), tloustka := 2) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = vypln
	s.set_corner_radius_all(polomer)
	if obrys.a > 0.0:
		s.border_color = obrys
		s.set_border_width_all(tloustka)
	s.content_margin_left = okraje.x
	s.content_margin_right = okraje.x
	s.content_margin_top = okraje.y
	s.content_margin_bottom = okraje.y
	return s


static func tema() -> Theme:
	if _tema: return _tema
	var t := Theme.new()
	t.default_font = Styl.pismo()
	t.default_font_size = BEZNE

	_tlacitko(t, "Button", VLOZKA, Color(0.82, 0.88, 0.95, 0.26), Styl.TEXT, Vector2(16, 8))
	_tlacitko(t, "Hlavni", Styl.MATA, Styl.MATA, TMA, Vector2(20, 9))
	t.set_stylebox("hover", "Hlavni", ramecek(Color("a9f7d6"), Color("a9f7d6"), 9, Vector2(20, 9)))
	t.set_stylebox("focus", "Hlavni", _obrys(Styl.TEXT))
	_tlacitko(t, "Nebezpecne", Color(Styl.CERVENA, 0.10), Color(Styl.CERVENA, 0.75), Styl.CHYBA, Vector2(16, 8))
	_tlacitko(t, "Male", VLOZKA, Color(0.82, 0.88, 0.95, 0.26), Styl.MATA, Vector2(12, 3))
	t.set_font_size("font_size", "Male", DROBNE)
	# Zbytek jsou tlačítka, která si obsah kreslí nebo skládají samy.
	_tlacitko(t, "Zalozka", Color.TRANSPARENT, Color.TRANSPARENT, Styl.TLUMENY, Vector2(16, 8))
	t.set_stylebox("pressed", "Zalozka", ramecek(Color(Styl.MATA, 0.13), Color.TRANSPARENT, 9, Vector2(16, 8)))
	t.set_stylebox("hover_pressed", "Zalozka", ramecek(Color(Styl.MATA, 0.18), Color.TRANSPARENT, 9, Vector2(16, 8)))
	t.set_color("font_pressed_color", "Zalozka", Styl.MATA)
	t.set_color("font_hover_pressed_color", "Zalozka", Styl.MATA)
	_tlacitko(t, "Radek", Color.TRANSPARENT, Color.TRANSPARENT, Styl.TEXT, Vector2(8, 5))
	t.set_font("font", "Radek", Styl.pismo())
	t.set_stylebox("pressed", "Radek", ramecek(Color(Styl.MATA, 0.13), Color.TRANSPARENT, 9, Vector2(8, 5)))
	t.set_stylebox("hover_pressed", "Radek", ramecek(Color(Styl.MATA, 0.18), Color.TRANSPARENT, 9, Vector2(8, 5)))

	t.set_color("font_color", "Label", Styl.TEXT)
	for druh: Array in [["Tlumeny", Styl.pismo(), BEZNE, Styl.TLUMENY], ["Drobny", Styl.pismo(), DROBNE, Styl.TLUMENY], ["Nadpis", Styl.tucne(), 27, Styl.TEXT],
			["Podnadpis", Styl.tucne(), 21, Styl.TEXT], ["Znacka", mono(700), DROBNE, Styl.MATA], ["Titulek", mono(700), DROBNE, Styl.TLUMENY]]:
		t.set_type_variation(druh[0], "Label")
		t.set_font("font", druh[0], druh[1])
		t.set_font_size("font_size", druh[0], druh[2])
		t.set_color("font_color", druh[0], druh[3])

	t.set_color("default_color", "RichTextLabel", Styl.TEXT)
	t.set_color("selection_color", "RichTextLabel", Color(Styl.MATA, 0.32))
	t.set_stylebox("normal", "RichTextLabel", StyleBoxEmpty.new())
	t.set_stylebox("focus", "RichTextLabel", StyleBoxEmpty.new())
	t.set_constant("line_separation", "RichTextLabel", 3)

	for s in ["normal", "focus", "read_only"]: t.set_stylebox(s, "TextEdit", StyleBoxEmpty.new())
	t.set_font("font", "TextEdit", mono())
	t.set_font_size("font_size", "TextEdit", 18)
	t.set_color("font_color", "TextEdit", Styl.TEXT)
	t.set_color("font_readonly_color", "TextEdit", Styl.TLUMENY)
	t.set_color("caret_color", "TextEdit", Styl.MATA)
	t.set_color("selection_color", "TextEdit", Color(Styl.MATA, 0.32))
	t.set_constant("caret_width", "TextEdit", 2)
	t.set_constant("line_spacing", "TextEdit", 3)

	t.set_type_variation("Karta", "PanelContainer")
	t.set_stylebox("panel", "Karta", ramecek(VLOZKA, Color(0.82, 0.88, 0.95, 0.13), 10, Vector2(14, 11), 1))
	t.set_type_variation("Ted", "PanelContainer")
	t.set_stylebox("panel", "Ted", ramecek(Color(Styl.MATA, 0.055), Color(Styl.MATA, 0.42), 12, Vector2(16, 14)))
	t.set_type_variation("Hotovo", "PanelContainer")
	t.set_stylebox("panel", "Hotovo", ramecek(Color(Styl.MATA, 0.10), Color.TRANSPARENT, 10, Vector2(14, 10)))
	t.set_type_variation("Prikaz", "PanelContainer")
	t.set_stylebox("panel", "Prikaz", ramecek(TMA, Color(Styl.MATA, 0.8), 9, Vector2(16, 11)))
	t.set_type_variation("Rada", "PanelContainer")
	t.set_stylebox("panel", "Rada", ramecek(Color(Styl.JANTAR, 0.12), Color.TRANSPARENT, 10, Vector2(14, 10)))

	for lista in ["VScrollBar", "HScrollBar"]:
		var draha := ramecek(Color.TRANSPARENT, Color.TRANSPARENT, 4, Vector2(4, 4))
		t.set_stylebox("scroll", lista, draha)
		t.set_stylebox("scroll_focus", lista, draha)
		t.set_stylebox("grabber", lista, ramecek(Color(0.82, 0.88, 0.95, 0.22), Color.TRANSPARENT, 4, Vector2(4, 4)))
		t.set_stylebox("grabber_highlight", lista, ramecek(Color(0.82, 0.88, 0.95, 0.4), Color.TRANSPARENT, 4, Vector2(4, 4)))
		t.set_stylebox("grabber_pressed", lista, ramecek(Color(Styl.MATA, 0.7), Color.TRANSPARENT, 4, Vector2(4, 4)))

	t.set_stylebox("panel", "TooltipPanel", ramecek(Color("151b23"), Color(0.82, 0.88, 0.95, 0.3), 8, Vector2(12, 7), 1))
	t.set_color("font_color", "TooltipLabel", Styl.TEXT)
	t.set_font_size("font_size", "TooltipLabel", DROBNE)
	_tema = t
	return t


static func _obrys(barva: Color) -> StyleBoxFlat:
	var s := ramecek(Color.TRANSPARENT, barva, 11, Vector2.ZERO)
	s.set_expand_margin_all(3)
	return s


static func _tlacitko(t: Theme, druh: String, vypln: Color, obrys: Color, pismo: Color, okraje: Vector2) -> void:
	if druh != "Button": t.set_type_variation(druh, "Button")
	t.set_stylebox("normal", druh, ramecek(vypln, obrys, 9, okraje))
	t.set_stylebox("hover", druh, ramecek(vypln.lerp(Styl.MATA, 0.12) if vypln.a > 0.0 else VLOZKA, Color(Styl.MATA, 0.85) if obrys.a > 0.0 else Color.TRANSPARENT, 9, okraje))
	t.set_stylebox("pressed", druh, ramecek(Color(Styl.MATA, 0.25), Styl.MATA, 9, okraje))
	t.set_stylebox("disabled", druh, ramecek(Color(0.82, 0.88, 0.95, 0.03), Color(0.82, 0.88, 0.95, 0.10) if obrys.a > 0.0 else Color.TRANSPARENT, 9, okraje))
	t.set_stylebox("focus", druh, _obrys(Styl.MATA))
	t.set_font("font", druh, Styl.tucne())
	t.set_font_size("font_size", druh, BEZNE)
	for stav in ["font_color", "font_hover_color", "font_focus_color", "font_pressed_color", "font_hover_pressed_color"]: t.set_color(stav, druh, pismo)
	t.set_color("font_disabled_color", druh, Color(Styl.TLUMENY, 0.55))


# ---------------------------------------------------------------- stavba prvků

static func napis(text: String, druh := "", zalomit := true) -> Label:
	var l := Label.new()
	l.text = text
	l.theme_type_variation = druh
	if zalomit: l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	return l


## Text s `kódem` v obrácených apostrofech. Jde označit myší a zkopírovat.
static func bohaty(text: String, barva := Styl.TEXT, uvod := "", velikost := BEZNE) -> RichTextLabel:
	var r := oznacitelny()
	r.fit_content = true
	r.scroll_active = false
	r.add_theme_font_size_override("normal_font_size", velikost)
	r.add_theme_color_override("default_color", barva)
	if uvod:
		r.push_font(Styl.tucne())
		r.push_color(Styl.TEXT)
		r.add_text(uvod + " ")
		r.pop()
		r.pop()
	var casti := text.split("`")
	for i in casti.size():
		if i % 2 == 0:
			r.add_text(casti[i])
			continue
		r.push_font(mono(), velikost - 1)
		r.push_color(Styl.MATA)
		r.add_text(casti[i])
		r.pop()
		r.pop()
	return r


static func kod(text: String, barva := Styl.TEXT, velikost := DROBNE) -> RichTextLabel:
	var r := oznacitelny()
	r.fit_content = true
	r.scroll_active = false
	r.autowrap_trim_flags = 0
	r.add_theme_font_override("normal_font", mono())
	r.add_theme_font_size_override("normal_font_size", velikost)
	r.add_theme_color_override("default_color", barva)
	r.add_text(text)
	return r


## Označování nesmí terminálu sebrat fokus, jinak by další napsaný znak zmizel.
static func oznacitelny() -> RichTextLabel:
	var r := RichTextLabel.new()
	r.selection_enabled = true
	r.focus_mode = Control.FOCUS_NONE
	r.deselect_on_focus_loss_enabled = false
	r.drag_and_drop_selection_enabled = false
	r.shortcut_keys_enabled = false
	r.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	r.mouse_filter = Control.MOUSE_FILTER_PASS
	r.add_to_group(OZNACITELNE)
	return r


static func tlacitko(text: String, akce: Callable, druh := "") -> Button:
	var b := Button.new()
	b.text = text
	b.theme_type_variation = druh
	b.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	b.pressed.connect(akce)
	return b


## Tlačítko, které má uvnitř víc řádků různého písma. Výšku si bere podle obsahu.
static func velke_tlacitko(obsah: Control, akce: Callable, druh := "", okraj := Vector2(14, 10)) -> Button:
	var b := tlacitko("", akce, druh)
	var m := MarginContainer.new()
	for strana in ["left", "right"]: m.add_theme_constant_override("margin_" + strana, int(okraj.x))
	for strana in ["top", "bottom"]: m.add_theme_constant_override("margin_" + strana, int(okraj.y))
	m.set_anchors_preset(Control.PRESET_FULL_RECT)
	m.add_child(obsah)
	b.add_child(m)
	bez_mysi(m)
	m.minimum_size_changed.connect(func() -> void: b.custom_minimum_size.y = m.get_combined_minimum_size().y)
	return b


static func bez_mysi(uzel: Control) -> void:
	uzel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for dite in uzel.get_children():
		if dite is Control: bez_mysi(dite)


static func sloupec(mezera := 10) -> VBoxContainer:
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", mezera)
	v.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return v


static func radek(mezera := 10) -> HBoxContainer:
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", mezera)
	h.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return h


static func karta(druh := "Karta") -> PanelContainer:
	var p := PanelContainer.new()
	p.theme_type_variation = druh
	p.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	p.mouse_filter = Control.MOUSE_FILTER_PASS
	return p


static func v_karte(druh: String, obsah: Control) -> PanelContainer:
	var k := karta(druh)
	k.add_child(obsah)
	return k


## Posuvná oblast, která s klávesnicí jede za vybraným prvkem.
static func posuvnik(obsah: Control) -> ScrollContainer:
	var s := ScrollContainer.new()
	s.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	s.follow_focus = true
	s.size_flags_vertical = Control.SIZE_EXPAND_FILL
	s.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	obsah.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	# Místo pro posuvník, aby neležel na textu.
	var m := MarginContainer.new()
	m.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	m.size_flags_vertical = Control.SIZE_EXPAND_FILL
	m.add_theme_constant_override("margin_right", 14)
	for strana in ["left", "top", "bottom"]: m.add_theme_constant_override("margin_" + strana, 4)
	m.add_child(obsah)
	s.add_child(m)
	return s


## Posune na daný prvek, bez něj na začátek.
static func posun_na(posuvnik: ScrollContainer, telo: Control, cil: Control) -> void:
	# Texty se zalomí až v rozložení, do té doby výšky neplatí.
	await posuvnik.get_tree().process_frame
	await posuvnik.get_tree().process_frame
	if cil == null: posuvnik.scroll_vertical = 0
	elif is_instance_valid(cil) and cil.is_inside_tree():
		var nahore := cil.global_position.y - telo.global_position.y
		# Vyšší část, než je okno, se ukáže od začátku.
		if cil.size.y > posuvnik.size.y: posuvnik.scroll_vertical = int(nahore)
		elif nahore < posuvnik.scroll_vertical: posuvnik.scroll_vertical = int(nahore)
		else: posuvnik.scroll_vertical = maxi(posuvnik.scroll_vertical, int(nahore + cil.size.y - posuvnik.size.y + 28.0))


static func radek_kroku(znak: String, nazev: String, barva: Color, ikona := "") -> HBoxContainer:
	var r := radek(12)
	var vlevo: Control
	if ikona:
		vlevo = Control.new()
		vlevo.custom_minimum_size.y = 24
		vlevo.draw.connect(func() -> void: Styl.ikona(vlevo, ikona, vlevo.size * 0.5, 22, Styl.MATA))
	else:
		vlevo = napis(znak, "Znacka", false)
		(vlevo as Label).add_theme_color_override("font_color", barva)
		(vlevo as Label).horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	vlevo.custom_minimum_size.x = 24
	r.add_child(vlevo)
	var l := napis(nazev)
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	l.add_theme_color_override("font_color", barva)
	r.add_child(l)
	return r


## Řádek, který po kliknutí ukáže, co je pod ním.
static func sbalene(otevrene: Dictionary[String, bool], klic: String, hlava: Control, obsah: Control) -> Control:
	var v := sloupec(4)
	var odsazeni := MarginContainer.new()
	odsazeni.add_theme_constant_override("margin_left", 8)
	odsazeni.add_child(obsah)
	odsazeni.visible = otevrene.get(klic, false)
	v.add_child(velke_tlacitko(hlava, func() -> void:
		odsazeni.visible = not odsazeni.visible
		otevrene[klic] = odsazeni.visible, "Radek", Vector2(8, 5)))
	v.add_child(odsazeni)
	return v


## Odkaz na dokumentaci. Otevírá ho počítač v prohlížeči, na najetí ukáže celou adresu.
static func odkaz(nazev: String, adresa: String, akce: Callable) -> Button:
	var b := tlacitko(nazev, akce, "Radek")
	b.alignment = HORIZONTAL_ALIGNMENT_LEFT
	b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	b.tooltip_text = adresa
	b.add_theme_color_override("font_color", MODRA)
	return b


## Hvězdy ★ v písmech hry nejsou a obrys ikony se od získané špatně pozná, proto plný tvar.
static func hvezda(ma: bool, velikost := 20) -> Control:
	var c := Control.new()
	c.custom_minimum_size = Vector2(velikost, velikost)
	c.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	c.mouse_filter = Control.MOUSE_FILTER_IGNORE
	c.draw.connect(func() -> void:
		var body := PackedVector2Array()
		for i in 11: body.append(c.size * 0.5 + Vector2.from_angle(-PI / 2 + PI * i / 5.0) * velikost * (0.5 if i % 2 == 0 else 0.21))
		if ma: c.draw_colored_polygon(body.slice(0, 10), Styl.ZLUTA)
		c.draw_polyline(body, Styl.ZLUTA if ma else Color(Styl.TLUMENY, 0.55), 1.5, true))
	return c


static func hvezdy(seznam: Array) -> HBoxContainer:
	var h := radek(4)
	h.size_flags_horizontal = Control.SIZE_SHRINK_END
	for h1: Dictionary in seznam: h.add_child(hvezda(h1.ma, 22))
	return h


## Hvězdy s názvem a podmínkou.
static func seznam_hvezd(seznam: Array) -> VBoxContainer:
	var v := sloupec(10)
	for jedna: Dictionary in seznam:
		var r := radek(12)
		var ikona := hvezda(jedna.ma, 24)
		ikona.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
		r.add_child(ikona)
		var text := sloupec(0)
		text.add_child(napis(jedna.nazev, "Podnadpis"))
		text.add_child(napis(jedna.text, "Tlumeny"))
		r.add_child(text)
		v.add_child(r)
	return v


## Sklo pod oknem na ploše počítače.
static func sklo() -> Sklo:
	var s := Sklo.new(14.0)
	s.nastav_parametr("nadech", Color(0.055, 0.071, 0.09, 0.88))
	s.set_anchors_preset(Control.PRESET_FULL_RECT)
	return s


## Text, který se na jeden řádek nevejde, skončí třemi tečkami.
static func zkrat(text: String, font: Font, velikost: int, sirka: float) -> String:
	if font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, velikost).x <= sirka: return text
	while text and font.get_string_size(text + "…", HORIZONTAL_ALIGNMENT_LEFT, -1, velikost).x > sirka: text = text.left(-1)
	return text.strip_edges() + "…"
