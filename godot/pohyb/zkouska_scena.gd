extends Node3D
## Zkušební scéna pohybu: byt, kamera, rozhraní, hráč a Karel. Metody foto_* volá nastroje/foto.sh.

## Nehotový model postavy nahradí kapsle.
const POSTAVA := "res://postavy/postava.tscn"

var byt := Byt.new()
var kamera: Camera3D = preload("res://zivot/kamera.gd").new()
var ovladani := Ovladani.new()
var hrac := _postava("hrac")
var karel := _postava("karel")
var hud: Node = preload("res://hud/hud.tscn").instantiate()
var _zrcadlo := Zrcadlo.new()


func _ready() -> void:
	var prostredi := WorldEnvironment.new()
	prostredi.environment = Environment.new()
	prostredi.environment.background_mode = Environment.BG_COLOR
	prostredi.environment.background_color = Color(0.02, 0.035, 0.06)
	prostredi.environment.tonemap_mode = Environment.TONE_MAPPER_AGX
	kamera.cull_mask = 524287
	kamera.far = 4000.0
	for n: Node in [prostredi, byt, kamera, _zrcadlo, preload("res://zivot/ladeni.tscn").instantiate(), hud, hrac, karel, ovladani]: add_child(n)
	for kdo: String in ["hráč", "Karel"]:
		if byt.casti.has(kdo): byt.casti[kdo].hide()
	_zrcadlo.material = byt.podlaha
	karel.position = Vector3(5.15, 0, -2.32)
	karel.rotation.y = deg_to_rad(180 + 116)
	ovladani.postava = hrac
	ovladani.kamera = kamera
	ovladani.karel = karel
	ovladani.zidle = byt.casti["židle"]
	ovladani.umisti(&"pocitac")


func _postava(kdo: String) -> Node3D:
	if not ResourceLoader.exists(POSTAVA) or not ResourceLoader.exists("res://podklady/postavy/%s.glb" % kdo): return preload("res://pohyb/zkouska_postava.gd").new()
	var p: Node3D = (load(POSTAVA) as PackedScene).instantiate()
	p.set("kdo", kdo)
	return p


func _process(_delta: float) -> void:
	_zrcadlo.sleduj(kamera)


## Pohled shora s řezem ve výšce očí. Zeleně volno, žlutě věci na zemi, červeně moc blízko nábytku, puntíky místa, čáry cesty od židle.
func foto_mrizka() -> void:
	hud.hide()
	hrac.hide()
	karel.hide()
	ovladani.povoleno = false
	kamera.set_process(false)
	kamera.projection = Camera3D.PROJECTION_ORTHOGONAL
	kamera.size = 7.0
	kamera.look_at_from_position(Vector3(3.1, 10.0, -1.75), Vector3(3.1, 0, -1.75), Vector3.FORWARD)
	kamera.near = 10.0 - 1.7
	var d: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://pohyb/mrizka.json"))
	var barvy := {".": Color(0.2, 1, 0.5, 0.35), ",": Color(1, 0.85, 0.1, 0.5), "-": Color(1, 0.15, 0.1, 0.28)}
	for z in d.radky.size():
		for x: int in (d.radky[z] as String).length():
			if barvy.has(d.radky[z][x]): _ctverec(Vector3(d.x + (x + 0.5) * d.bunka, 1.6, d.z + (z + 0.5) * d.bunka), d.bunka * 0.92, barvy[d.radky[z][x]])
	var od: Vector3 = Mista.SEZNAM[&"pocitac"].stoj
	for id in Mista.SEZNAM:
		var p := Mista.postaveni(id, karel, ovladani.navigace)
		for b in ovladani.navigace.cesta(od, p.stoj): _ctverec(b + Vector3.UP * 1.62, 0.03, Color(1, 1, 1, 0.9))
		_ctverec(p.stoj + Vector3.UP * 1.64, 0.14, Color(0.1, 0.5, 1, 1))
		_ctverec(p.stoj + Vector3(sin(p.uhel), 0, cos(p.uhel)) * 0.14 + Vector3.UP * 1.64, 0.07, Color(0.1, 0.5, 1, 1))


func _ctverec(kde: Vector3, velikost: float, barva: Color) -> void:
	var m := MeshInstance3D.new()
	var plocha := PlaneMesh.new()
	plocha.size = Vector2.ONE * velikost
	var latka := StandardMaterial3D.new()
	latka.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	latka.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	latka.no_depth_test = true
	latka.albedo_color = barva
	m.mesh = plocha
	m.material_override = latka
	add_child(m)
	m.position = kde


func foto_gauc() -> void:
	ovladani.umisti(&"gauc")


func foto_pocitac() -> void:
	ovladani.umisti(&"pocitac")
