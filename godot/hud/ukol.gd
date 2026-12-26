extends Control
## Karta aktivního úkolu.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")


func _ready() -> void:
	var sklo := Sklo.new(14.0)
	add_child(sklo)
	sklo.umisti(Rect2(Vector2.ZERO, size))


func _draw() -> void:
	Styl.ikona(self, "diamond", Vector2(34, 25), 31.0, Styl.JANTAR)
	Styl.napis(self, Vector2(62, 25), "První zakázka", Styl.tucne(), 23, Styl.ZLUTA)
	draw_line(Vector2(18, 45), Vector2(size.x - 18, 45), Styl.LINKA, 1.0)
	Styl.pilulka(self, Rect2(31, 57, 19, 19), 4, Color.TRANSPARENT, Styl.TEXT, 2)
	Styl.napis(self, Vector2(72, 66), "Promluv s Karlem", Styl.pismo(), 21, Styl.TEXT)
	draw_line(Vector2(18, 87), Vector2(size.x - 18, 87), Styl.LINKA, 1.0)
	Styl.napis(self, Vector2(31, 106), "Odměna: ???", Styl.pismo("ibm-plex-sans", 400, 0.2), 19, Styl.TLUMENY)
