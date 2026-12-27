extends Control
## Peníze a reputace vpravo nahoře. Šířky pilulek rostou s textem, pravý okraj drží.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

var penize: int = 4850
var reputace: int = 0
var _sklo_penize: Sklo
var _sklo_reputace: Sklo


func _ready() -> void:
	_sklo_penize = Sklo.new(23.0)
	_sklo_reputace = Sklo.new(23.0)
	# Karta je širší než pilulky, kliknutí proto zachytí jen ony.
	_sklo_penize.mouse_filter = Control.MOUSE_FILTER_STOP
	_sklo_reputace.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_sklo_penize)
	add_child(_sklo_reputace)


func nastav(stav: Dictionary) -> void:
	penize = int(stav.get("penize", penize))
	reputace = int(stav.get("reputace", reputace))
	queue_redraw()


## Zabraná plocha: jen pilulky, celý uzel je širší.
func plocha() -> Rect2:
	return _sklo_penize.get_global_rect().merge(_sklo_reputace.get_global_rect())


## České oddělení tisíců mezerou.
static func castka(n: int) -> String:
	var cislice := str(absi(n))
	var ven := ""
	while cislice.length() > 3:
		ven = " " + cislice.right(3) + ven
		cislice = cislice.left(-3)
	return ("−" if n < 0 else "") + cislice + ven


func _draw() -> void:
	var tucne := Styl.tucne()
	var normalni := Styl.pismo()
	var t_penize := "%s Kč" % castka(penize)
	var t_rep := "Reputace %d" % reputace
	var s_rep := maxf(216.0, normalni.get_string_size(t_rep, HORIZONTAL_ALIGNMENT_LEFT, -1, 21).x + 86.0)
	var s_pen := maxf(196.0, tucne.get_string_size(t_penize, HORIZONTAL_ALIGNMENT_LEFT, -1, 23).x + 80.0)
	var r_rep := Rect2(size.x - s_rep, 0, s_rep, 47)
	var r_pen := Rect2(r_rep.position.x - 20.0 - s_pen, 0, s_pen, 47)
	_sklo_reputace.umisti(r_rep)
	_sklo_penize.umisti(r_pen)
	var y := 23.5
	Styl.ikona(self, "wallet", Vector2(r_pen.position.x + 36, y), 30.0, Styl.JANTAR)
	Styl.napis(self, Vector2(r_pen.position.x + 64, y), t_penize, tucne, 23, Styl.TEXT)
	_hvezda(Vector2(r_rep.position.x + 34, y), 15.5)
	Styl.napis(self, Vector2(r_rep.position.x + 62, y), t_rep, normalni, 21, Styl.TEXT)


func _hvezda(stred: Vector2, r: float) -> void:
	var body := PackedVector2Array()
	for i in 10:
		body.append(stred + Vector2.from_angle(-PI / 2 + TAU * i / 10.0) * (r if i % 2 == 0 else r * 0.47))
	draw_colored_polygon(body, Styl.JANTAR)
	body.append(body[0])
	draw_polyline(body, Styl.JANTAR, 1.6, true)
