extends "res://nastroje/zaklad.gd"
## Projde stavy zkušební scény, každý vyfotí a změří, že se texty neořezávají a karty nepřekrývají:
## nastroje/zkus.sh hud/zkouska_stavu [složka na snímky]

const Styl := preload("res://hud/styl.gd")
const KARTY: Array[String] = ["KartaPostavy", "HorniLista", "Ukol", "Lokace", "ListaAkci", "Rozhovor", "Napoveda", "Prubeh", "Panel", "Hlasitost", "Nabidka", "Popisek", "Znacky/Vyzva"]
const VRSTVY: Array[String] = ["Budik", "Report", "Tma"]


func _initialize() -> void:
	var scena := load("res://hud/zkouska_hud.tscn") as PackedScene
	for stav: String in (load("res://hud/zkouska_hud.gd") as GDScript).get_script_constant_map()["STAVY"]:
		var s: Node = scena.instantiate()
		root.add_child(s)
		await cekej(3)
		var pred := chyby
		s.call(stav)
		await cekej(50)
		_zmer(stav, s.hud.get_node("Koren"))
		if chyby == pred: over(stav, true)
		await snimek(stav)
		s.free()
		await cekej(2)
	konec()


func _vidi(c: CanvasItem) -> bool:
	var pruhlednost := 1.0
	var n: Node = c
	while n is CanvasItem:
		pruhlednost *= (n as CanvasItem).modulate.a
		n = n.get_parent()
	return c.is_visible_in_tree() and pruhlednost > 0.05


func _chyba(stav: String, text: String) -> void:
	over("%s: %s" % [stav, text], false)


func _zmer(stav: String, koren: Control) -> void:
	# Celoobrazovková vrstva zakrývá všechno pod sebou, měří se pak jen ona.
	var nahore: Control = koren
	for v in VRSTVY:
		if nahore == koren and _vidi(koren.get_node(v)):
			nahore = koren.get_node(v)
	var plocha := koren.get_global_rect()
	var texty: Array[Label] = []
	for l: Label in nahore.find_children("*", "Label", true, false):
		if _vidi(l) and l.text:
			texty.append(l)
	for l in texty:
		if l.get_visible_line_count() < l.get_line_count():
			_chyba(stav, "oříznutý text „%s“ (%d z %d řádků)" % [l.text.left(40), l.get_visible_line_count(), l.get_line_count()])
	var obdelniky: Array[Rect2] = []
	for l in texty.duplicate() as Array[Label]:
		var r := l.get_global_rect()
		var p := l.get_parent()
		while p is Control:
			if p is ScrollContainer:
				r = r.intersection((p as Control).get_global_rect())
			p = p.get_parent()
		if r.size.x < 3.0 or r.size.y < 3.0:
			texty.erase(l)  # odjel mimo posuvný seznam
			continue
		obdelniky.append(r.grow(-1.0))
		if not plocha.encloses(r):
			_chyba(stav, "text mimo obraz „%s“ %s" % [l.text.left(40), r])
	for i in texty.size():
		for j in range(i + 1, texty.size()):
			if obdelniky[i].intersects(obdelniky[j]):
				_chyba(stav, "texty přes sebe „%s“ a „%s“" % [texty[i].text.left(30), texty[j].text.left(30)])
	if nahore != koren:
		return
	var karty: Dictionary[String, Rect2] = {}
	for k in KARTY:
		var c: Control = koren.get_node(k)
		if _vidi(c):
			karty[k] = c.get_global_rect()
	for k: String in ["Oznameni", "Ekonomika"]:
		var r: Rect2 = koren.get_node(k).plocha()
		if r.has_area():
			karty[k] = r
	var jmena := karty.keys()
	for i in jmena.size():
		if not plocha.encloses(karty[jmena[i]]):
			_chyba(stav, "karta %s mimo obraz %s" % [jmena[i], karty[jmena[i]]])
		for j in range(i + 1, jmena.size()):
			if karty[jmena[i]].intersects(karty[jmena[j]]):
				_chyba(stav, "karty přes sebe %s %s a %s %s" % [jmena[i], karty[jmena[i]], jmena[j], karty[jmena[j]]])
