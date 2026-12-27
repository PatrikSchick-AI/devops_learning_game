extends RefCounted
## Společné barvy, písma, ikony a kreslicí pomůcky HUD.

const MATA := Color("7ff0c0")
const JANTAR := Color("f2b84b")
const ZLUTA := Color("f5d06a")
const TEXT := Color("f1f4f7")
const TLUMENY := Color("b4bec9")
const LINKA := Color(0.82, 0.88, 0.95, 0.17)
const CERVENA := Color("e5574f")
## Základní červená je na text moc tmavá.
const CHYBA := Color("ff8a80")

static var _pisma: Dictionary = {}
static var _textury: Dictionary = {}


## Písmo je rozdělené na latin a latin-ext; bez záložního by háčky spadly na systémové písmo.
static func pismo(rodina: String = "ibm-plex-sans", vaha: int = 400, sklon: float = 0.0) -> Font:
	var klic := "%s-%d-%.2f" % [rodina, vaha, sklon]
	if not _pisma.has(klic):
		var p := FontVariation.new()
		p.base_font = load("res://pisma/%s-latin-%d-normal.woff2" % [rodina, vaha])
		var zalohy: Array[Font] = [load("res://pisma/%s-latin-ext-%d-normal.woff2" % [rodina, vaha]) as Font]
		p.fallbacks = zalohy
		if sklon != 0.0:
			p.variation_transform = Transform2D(Vector2(1.0, 0.0), Vector2(sklon, 1.0), Vector2.ZERO)
		_pisma[klic] = p
	return _pisma[klic]


static func tucne() -> Font:
	return pismo("ibm-plex-sans", 600)


## Ikony se importují bez mipmap a zmenšené by zubatěly, proto se doplní za běhu.
static func s_mipmapami(cesta: String) -> Texture2D:
	if not _textury.has(cesta):
		var obraz: Image = (load(cesta) as Texture2D).get_image()
		if obraz.is_compressed():
			obraz.decompress()
		obraz.generate_mipmaps()
		_textury[cesta] = ImageTexture.create_from_image(obraz)
	return _textury[cesta]


static func ikona(cil: CanvasItem, nazev: String, stred: Vector2, velikost: float, barva: Color) -> void:
	var r := Rect2(stred - Vector2.ONE * velikost * 0.5, Vector2.ONE * velikost)
	cil.draw_texture_rect(s_mipmapami("res://ikony/%s.svg" % nazev), r, false, barva)


## Text svisle vystředěný na bod; zarovnání -1 doleva od bodu (bod je levý okraj), 0 střed, 1 pravý okraj.
static func napis(cil: CanvasItem, bod: Vector2, text: String, font: Font, velikost: int, barva: Color, zarovnani: int = -1) -> float:
	var sirka := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, velikost).x
	var x := bod.x
	if zarovnani == 0:
		x -= sirka * 0.5
	elif zarovnani == 1:
		x -= sirka
	var y := bod.y + (font.get_ascent(velikost) - font.get_descent(velikost)) * 0.5
	cil.draw_string(font, Vector2(x, y), text, HORIZONTAL_ALIGNMENT_LEFT, -1, velikost, barva)
	return sirka


## Zaoblený obdélník s vyhlazenou hranou.
static func pilulka(cil: CanvasItem, r: Rect2, polomer: float, barva: Color, obrys: Color = Color.TRANSPARENT, tloustka: int = 0) -> void:
	var s := StyleBoxFlat.new()
	s.bg_color = barva
	s.set_corner_radius_all(int(polomer))
	s.anti_aliasing = true
	if tloustka > 0:
		s.border_color = obrys
		s.set_border_width_all(tloustka)
	cil.draw_style_box(s, r)


## Kulatý portrét z res://hud/portrety/; dokud soubor není, nakreslí siluetu.
static func portret(cil: CanvasItem, jmeno: String, stred: Vector2, polomer: float) -> void:
	var cesta := "res://hud/portrety/%s.png" % jmeno.to_lower()
	cil.draw_circle(stred + Vector2(0, 3), polomer + 5.0, Color(0, 0, 0, 0.35), true, -1.0, true)
	cil.draw_circle(stred, polomer + 3.0, Color(0.07, 0.09, 0.115), true, -1.0, true)
	var body := PackedVector2Array()
	for i in 72:
		body.append(stred + Vector2.from_angle(TAU * i / 72.0) * polomer)
	if ResourceLoader.exists(cesta):
		var t := s_mipmapami(cesta)
		# Neobdélníkový poměr stran se ořízne na čtverec uprostřed.
		var strana := minf(t.get_width(), t.get_height())
		var meritko := Vector2(strana / t.get_width(), strana / t.get_height())
		var uv := PackedVector2Array()
		for b in body:
			uv.append(Vector2(0.5, 0.5) + (b - stred) / (polomer * 2.0) * meritko)
		cil.draw_colored_polygon(body, Color.WHITE, uv, t)
	else:
		cil.draw_colored_polygon(body, Color("2b3644"))
		var k := polomer
		var silueta := Color("8d9bac")
		cil.draw_circle(stred + Vector2(0, -0.18 * k), 0.36 * k, silueta, true, -1.0, true)
		# Ramena: horní půlelipsa, dole zarovnaná obloukem portrétu.
		var ramena := PackedVector2Array()
		for i in 25:
			var u := PI + PI * i / 24.0
			ramena.append(stred + Vector2(cos(u) * 0.68 * k, 0.72 * k + sin(u) * 0.46 * k))
		for i in range(1, 16):
			var u := lerpf(0.76, PI - 0.76, i / 16.0)
			ramena.append(stred + Vector2.from_angle(u) * 0.99 * k)
		cil.draw_colored_polygon(ramena, silueta)
	cil.draw_arc(stred, polomer + 0.5, 0.0, TAU, 96, Color(0.86, 0.9, 0.95, 0.75), 2.0, true)


const ZALOMENI := TextServer.BREAK_MANDATORY | TextServer.BREAK_WORD_BOUND | TextServer.BREAK_ADAPTIVE


## Zalamovaný text známé šířky. Výšku má spočítanou hned: Label ji sám zná až po rozmístění
## a karty by při prvním zobrazení poskočily.
static func odstavec(obsah: String, sirka: float, velikost: int, barva: Color, font: Font = null) -> Label:
	var l := Label.new()
	var f := font if font else pismo()
	l.text = obsah
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.clip_text = true  # bez toho by minimální výšku určoval Label podle dočasné nulové šířky
	l.add_theme_font_override("font", f)
	l.add_theme_font_size_override("font_size", velikost)
	l.add_theme_color_override("font_color", barva)
	l.add_theme_constant_override("line_spacing", 0)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	l.custom_minimum_size = Vector2(sirka, ceilf(f.get_multiline_string_size(obsah, HORIZONTAL_ALIGNMENT_LEFT, sirka, velikost, -1, ZALOMENI).y) + 1.0)
	l.size = l.custom_minimum_size
	return l


static func sirka_textu(obsah: String, velikost: int, font: Font = null) -> float:
	return ceilf((font if font else pismo()).get_string_size(obsah, HORIZONTAL_ALIGNMENT_LEFT, -1, velikost).x) + 1.0


## Klávesa v rámečku, stejná jako ve výzvě "[E] Promluvit".
static func klavesa(cil: CanvasItem, r: Rect2, znak: String, barva: Color = MATA) -> void:
	pilulka(cil, r, 7, Color(barva, 0.1), barva, 2)
	napis(cil, r.get_center(), znak, tucne(), 17, barva, 0)


## Štítek klávesy, která tlačítko zastoupí.
static func stitek(cil: CanvasItem, r: Rect2, znak: String, velikost: int) -> void:
	pilulka(cil, r, 7, Color(0.06, 0.08, 0.1, 0.96), Color(0.82, 0.88, 0.95, 0.42), 1)
	napis(cil, r.get_center(), znak, tucne(), velikost, TEXT, 0)


## Celé číslo s pevnou mezerou po tisících.
static func cislo(hodnota: float) -> String:
	var s := str(absi(roundi(hodnota)))
	var ven := ""
	while s.length() > 3:
		ven = "\u00a0" + s.right(3) + ven
		s = s.left(-3)
	return ("−" if roundi(hodnota) < 0 else "") + s + ven


static func smaz_deti(uzel: Node) -> void:
	for dite in uzel.get_children():
		uzel.remove_child(dite)
		dite.queue_free()


## Plynule ukáže nebo schová uzel. Předchozí prolínání zruší, jinak by se rychlé přepnutí popralo.
static func prolni(uzel: CanvasItem, ukaz: bool, doba: float = 0.16) -> void:
	if uzel.has_meta("prolinani"):
		(uzel.get_meta("prolinani") as Tween).kill()
	if ukaz and not uzel.visible:
		uzel.modulate.a = 0.0
		uzel.visible = true
	var t := uzel.create_tween()
	uzel.set_meta("prolinani", t)
	t.tween_property(uzel, "modulate:a", 1.0 if ukaz else 0.0, doba)
	if not ukaz:
		t.tween_callback(uzel.hide)


## Úzký posuvník; výchozí vzhled Godotu by se sklem neladil.
static func posuvnik(s: ScrollContainer) -> void:
	s.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	s.follow_focus = false
	# Na konci seznamu by jinak kolečko propadlo do světa a přiblížilo kameru.
	s.mouse_force_pass_scroll_events = false
	var lista := s.get_v_scroll_bar()
	for d: Array in [["scroll", LINKA], ["grabber", Color(MATA, 0.55)], ["grabber_highlight", MATA], ["grabber_pressed", MATA]]:
		var b := StyleBoxFlat.new()
		b.bg_color = d[1]
		b.set_corner_radius_all(3)
		b.content_margin_left = 3
		b.content_margin_right = 3
		lista.add_theme_stylebox_override(d[0], b)
