extends BaseButton
## Pauza (krok 0) nebo 1×/2×/3× s plnými tvary, jaké tenké obrysové ikony nedají.

const Styl := preload("res://hud/styl.gd")

var krok: int = 0
var aktivni: bool = false:
	set(v):
		aktivni = v
		queue_redraw()


func _init(cislo: int = 0) -> void:
	krok = cislo
	focus_mode = Control.FOCUS_NONE
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	mouse_entered.connect(queue_redraw)
	mouse_exited.connect(queue_redraw)


func _draw() -> void:
	var s := size * 0.5
	var barva := Styl.MATA if aktivni else (Color.WHITE if is_hovered() else Color("cdd5de"))
	if is_hovered():
		Styl.pilulka(self, Rect2(Vector2.ZERO, size), 9, Color(1, 1, 1, 0.08))
	if krok == 0:
		Styl.pilulka(self, Rect2(s + Vector2(-8, -9), Vector2(6, 18)), 2, barva)
		Styl.pilulka(self, Rect2(s + Vector2(2, -9), Vector2(6, 18)), 2, barva)
		return
	var sirka := 17.0 if krok == 1 else 12.0
	var x := s.x - krok * sirka * 0.5 + (1.0 if krok == 1 else 0.0)
	for i in krok:
		var t := PackedVector2Array([
			Vector2(x + i * sirka, s.y - 10), Vector2(x + (i + 1) * sirka + 0.5, s.y), Vector2(x + i * sirka, s.y + 10)])
		draw_colored_polygon(t, barva)
		t.append(t[0])
		draw_polyline(t, barva, 1.2, true)
