extends Node3D
## Zkušební scéna postav. Bez argumentů přehraje postupně všechny pohyby na jejich místech v bytě.
## S argumenty je nafotí: godot --path <projekt> res://postavy/zkouska.tscn -- <složka> [kdo:pohyb …]
## Každý pohyb má jeden list: sloupce jsou okamžiky, řádky herní kamera a dva pohledy zblízka.

const HRAC: Array[StringName] = [&"stoji", &"jde", &"sedni", &"sedi", &"k_psani", &"pise", &"vstan", &"lehni", &"lezi", &"vstan_z_postele", &"bere", &"ji", &"mava", &"mluvi", &"telefon"]
const KAREL: Array[StringName] = [&"stoji", &"jde", &"stoji_pizza", &"jde_pizza", &"mava_pizza", &"dava", &"mluvi", &"mava", &"telefon", &"bere", &"ji"]
const VOLNO := Vector3(4.25, 0, -2.35)
const OKAMZIKU := 6
## Zblízka: odkud a kam se kouká proti místu, u volného místa v osách postavy.
const POHLEDY := {
	&"volno": [[Vector3(0.9, 1.35, 2.6), Vector3(0, 0.92, 0)], [Vector3(2.7, 1.1, 0.15), Vector3(0, 0.92, 0)]],
	&"pocitac": [[Vector3(1.75, 1.45, 1.35), Vector3(0.05, 0.75, 0)], [Vector3(-1.55, 1.25, 1.15), Vector3(0.05, 0.75, 0)]],
	&"postel": [[Vector3(1.9, 1.9, 1.5), Vector3(0.1, 0.65, 0.3)], [Vector3(-0.1, 1.5, 2.9), Vector3(0, 0.75, 0.2)]],
}

@onready var _byt: Byt = $Byt
@onready var _kamera: Camera3D = $Kamera
@onready var _popis: Label = $Popis
var _postavy: Dictionary[String, Postava] = {}
var _zidle_doma: Transform3D


func _ready() -> void:
	_zidle_doma = _byt.casti["židle"].transform
	for kdo: String in ["hrac", "karel"]:
		var p: Postava = preload("res://postavy/postava.tscn").instantiate()
		p.kdo = kdo
		add_child(p)
		p.visible = false
		_postavy[kdo] = p
	var a := OS.get_cmdline_user_args()
	if a.is_empty(): _prehraj()
	else: _nafot(a[0], a.slice(1))


func _misto(pohyb: StringName) -> StringName:
	if pohyb in [&"sedni", &"sedi", &"k_psani", &"pise", &"vstan"]: return &"pocitac"
	return &"postel" if pohyb in Postava.VLEZE else &"volno"


## Postaví postavu tak, jak ji v daném okamžiku vede Ovladani.
func _umisti(p: Postava, pohyb: StringName, cas: float) -> void:
	var misto := _misto(pohyb)
	p.position = VOLNO
	p.rotation.y = 0.35
	if misto == &"volno": return
	var k: Dictionary = Mista.SEZNAM[misto].kotva
	var stoj := Mista.postaveni(misto, null, null)
	var posun := smoothstep(0.0, p.delka(pohyb), cas) if pohyb == k.tam else 1.0 - smoothstep(0.0, p.delka(pohyb), cas) if pohyb == k.zpet else 1.0
	p.position = (stoj.stoj as Vector3).lerp(k.bod, posun)
	var presun := pohyb in [k.tam, k.zpet]
	p.rotation.y = stoj.uhel if presun and k.has("tocna") else lerp_angle(stoj.uhel, k.uhel, posun)
	if k.has("tocna"):
		var osa := Basis(Vector3.UP, p.rotation.y - k.uhel)
		_byt.casti["židle"].transform = Transform3D(osa, k.bod - osa * k.bod) * _zidle_doma


func _prehraj() -> void:
	for dvojice: Array in [["hrac", HRAC], ["karel", KAREL]]:
		var p := _postavy[dvojice[0]]
		p.visible = true
		for pohyb: StringName in dvojice[1]:
			_popis.text = "%s: %s" % [p.kdo, pohyb]
			p.pizza("pizza" in pohyb or pohyb == &"dava")
			p.hraj(pohyb)
			var trva := p.delka(pohyb) * (3.0 if pohyb == &"jde" or pohyb == &"jde_pizza" else 1.0)
			var cas := 0.0
			while cas < trva:
				_umisti(p, pohyb, cas)
				cas += get_process_delta_time()
				await get_tree().process_frame
		p.visible = false
	get_tree().quit()


func _nafot(slozka: String, jen: PackedStringArray) -> void:
	_popis.visible = false
	var herni := _kamera.global_transform
	var bunka := Vector2i(420, 560)
	for dvojice: Array in [["hrac", HRAC], ["karel", KAREL]]:
		var p := _postavy[dvojice[0]]
		p.process_mode = Node.PROCESS_MODE_DISABLED
		p._prehravac.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
		p.visible = true
		for pohyb: StringName in dvojice[1]:
			if not jen.is_empty() and not "%s:%s" % [p.kdo, pohyb] in jen or p.delka(pohyb) == 0.0: continue
			var list := Image.create_empty(bunka.x * OKAMZIKU, bunka.y * 3, false, Image.FORMAT_RGB8)
			p.hraj(pohyb, 0.0)
			p.pizza("pizza" in pohyb or pohyb == &"dava")
			for i in OKAMZIKU:
				var cas := p.delka(pohyb) * i / (OKAMZIKU - (0.0 if pohyb in Postava.SMYCKY else 1.0))
				_umisti(p, pohyb, cas)
				p._prehravac.play(pohyb, 0.0)
				p._prehravac.seek(cas, true)
				var stred := p.position + Vector3.UP * 0.85
				for r in 3:
					_kamera.global_transform = herni
					_kamera.fov = 33.2
					if r:
						var misto := _misto(pohyb)
						var z: Array = POHLEDY[misto][r - 1]
						var kolem := p.global_transform if misto == &"volno" else Transform3D(Basis.IDENTITY, Mista.SEZNAM[misto].kotva.bod)
						_kamera.fov = 42.0
						_kamera.look_at_from_position(kolem * (z[0] as Vector3), kolem * (z[1] as Vector3))
					for n in 10: await get_tree().process_frame
					await RenderingServer.frame_post_draw
					var o := get_viewport().get_texture().get_image()
					o.convert(Image.FORMAT_RGB8)
					# Z herní kamery jen výřez kolem postavy v plném rozlišení, zblízka celá výška.
					var vyrez := Vector2i(bunka.x, bunka.y) if r == 0 else Vector2i(o.get_height() * bunka.x / bunka.y, o.get_height())
					var kde := Vector2i(_kamera.unproject_position(stred)) if r == 0 else o.get_size() / 2
					var roh := (kde - vyrez / 2).clamp(Vector2i.ZERO, o.get_size() - vyrez)
					o = o.get_region(Rect2i(roh, vyrez))
					o.resize(bunka.x, bunka.y, Image.INTERPOLATE_LANCZOS)
					list.blit_rect(o, Rect2i(Vector2i.ZERO, bunka), Vector2i(i * bunka.x, r * bunka.y))
			list.save_png("%s/%s-%s.png" % [slozka, p.kdo, pohyb])
			print("FOTO ", p.kdo, " ", pohyb)
		p.visible = false
	get_tree().quit()
