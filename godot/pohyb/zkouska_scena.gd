extends Node3D
## Zkušební scéna pohybu: byt, kamera, rozhraní, hráč a Karel.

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
	karel.position = Rezie.KAREL_VE_DVERICH
	karel.rotation.y = Rezie.KAREL_UHEL
	ovladani.postava = hrac
	ovladani.kamera = kamera
	ovladani.karel = karel
	ovladani.zidle = byt.casti["židle"]
	ovladani.umisti(&"pocitac")


func _postava(kdo: String) -> Node3D:
	var p: Node3D = (load("res://postavy/postava.tscn") as PackedScene).instantiate()
	p.set("kdo", kdo)
	return p


func _process(_delta: float) -> void:
	_zrcadlo.sleduj(kamera)
