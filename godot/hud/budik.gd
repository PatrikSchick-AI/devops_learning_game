extends Control
## Noční telefon: tma, svítící displej s upozorněním a vibrace. Vezme ho klik nebo E.

const Styl := preload("res://hud/styl.gd")

signal vypnut

const TELEFON := Vector2(330, 640)

var cas := "3:07"
var zvoni := false
var _telefon := Control.new()
var _text: Label
var _od := ""
var _zare := TextureRect.new()
var _t := 0.0


func _ready() -> void:
	var prechod := Gradient.new()
	prechod.colors = PackedColorArray([Color(0.42, 0.62, 0.86, 0.34), Color(0.2, 0.34, 0.56, 0.11), Color(0.1, 0.16, 0.3, 0.0)])
	prechod.offsets = PackedFloat32Array([0.0, 0.45, 1.0])
	var kruh := GradientTexture2D.new()
	kruh.gradient = prechod
	kruh.fill = GradientTexture2D.FILL_RADIAL
	kruh.fill_from = Vector2(0.5, 0.5)
	kruh.fill_to = Vector2(1.0, 0.5)
	kruh.width = 512
	kruh.height = 512
	_zare.texture = kruh
	_zare.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_zare.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_zare.size = Vector2(1500, 1500)
	add_child(_zare)
	_telefon.size = TELEFON
	_telefon.pivot_offset = TELEFON * 0.5
	_telefon.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_telefon.draw.connect(_kresli)
	add_child(_telefon)
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	visible = false
	set_process(false)


## Text „Pepa69: Vole, spíš?“ má odesílatele před dvojtečkou, bez něj volá dohled nad servery.
func zazvon(text: String) -> void:
	if _text:
		_text.free()
	var kdo := text.get_slice(": ", 0)
	_od = kdo if kdo != text and not " " in kdo else "Monitoring"
	_text = Styl.odstavec(text.trim_prefix(kdo + ": ") if _od == kdo else text, TELEFON.x - 76.0, 22, Styl.TEXT, Styl.tucne())
	_text.position = Vector2(38, 268)
	_telefon.add_child(_text)
	_telefon.position = ((size - TELEFON) * 0.5).round()
	_zare.position = (size - _zare.size) * 0.5
	_telefon.queue_redraw()
	zvoni = true
	_t = 0.0
	set_process(true)
	Styl.prolni(self, true, 0.12)


func vezmi() -> void:
	if not zvoni:
		return
	zvoni = false
	set_process(false)
	_telefon.rotation = 0.0
	Styl.prolni(self, false, 0.3)
	vypnut.emit()


func _gui_input(udalost: InputEvent) -> void:
	var tl := udalost as InputEventMouseButton
	if tl and tl.pressed and tl.button_index == MOUSE_BUTTON_LEFT:
		vezmi()


func _process(delta: float) -> void:
	_t += delta
	# Dvě krátká zavrnění a pauza, jako skutečný telefon na nočním stolku.
	var takt := fmod(_t, 2.2)
	var vrni := takt < 0.45 or (takt > 0.65 and takt < 1.1)
	_telefon.rotation = sin(_t * 78.0) * 0.011 if vrni else 0.0
	_zare.modulate.a = 1.0 if vrni else 0.82


func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), Color(0.008, 0.012, 0.02))


func _kresli() -> void:
	var c := _telefon
	var stred := TELEFON.x * 0.5
	Styl.pilulka(c, Rect2(Vector2.ZERO, TELEFON), 44, Color("0b0f14"), Color("55606e"), 3)
	Styl.pilulka(c, Rect2(11, 11, TELEFON.x - 22, TELEFON.y - 22), 35, Color("16273d"))
	Styl.pilulka(c, Rect2(stred - 42, 24, 84, 20), 10, Color("0b0f14"))
	Styl.napis(c, Vector2(stred, 124), cas, Styl.tucne(), 78, Styl.TEXT, 0)
	var karta := Rect2(24, 210, TELEFON.x - 48, _text.size.y + 76)
	Styl.pilulka(c, karta, 20, Color(0.93, 0.96, 1.0, 0.13), Color(Styl.CERVENA, 0.9), 2)
	c.draw_circle(Vector2(50, 238), 11.0, Styl.CERVENA, true, -1.0, true)
	Styl.napis(c, Vector2(50, 238), "!", Styl.tucne(), 17, Color.WHITE, 0)
	Styl.napis(c, Vector2(70, 238), _od, Styl.pismo(), 18, Color("ffc9c4"))
	Styl.klavesa(c, Rect2(stred - 84, TELEFON.y - 78, 32, 32), "E")
	Styl.napis(c, Vector2(stred - 40, TELEFON.y - 62), "Vzít telefon", Styl.tucne(), 20, Styl.TEXT)
