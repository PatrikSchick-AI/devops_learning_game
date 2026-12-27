extends Node3D
## Hlavní scéna: byt, město za oknem, postavy, světlo podle hodiny a ukládání. Co se v bytě děje, vede Rezie.

const ULOZENO := "user://zivot.json"
const UKLADAT_PO := 5.0

@onready var byt: Byt = $Byt
@onready var kamera: Kamera = $Kamera
@onready var zrcadlo: Zrcadlo = $Zrcadlo

## Nad tolika body obrazu (širší monitor než 2560×1440) se 3D počítá menší, aby hra držela 120 snímků za sekundu. Doostří ho FSR 2.
const VELKY_OBRAZ := 5_000_000

var hra: Hra
var most := Most.new()
var rezie := Rezie.new()
var ovladani := Ovladani.new()
var hrac: Postava
var karel: Postava
var pocitac: Pocitac
var hud: Node
var mesto: Node
var lampy_sviti := 1.0
## Pro focení: zastaví čas a přebije hodinu.
var foto_hodina := -1.0
var _posledni_minuta := -1
var _ulozit_za := UKLADAT_PO
var _zmeneno := false


func _ready() -> void:
	get_viewport().size_changed.connect(_ostrost)
	_ostrost()
	mesto = _pridej("res://mesto/mesto.tscn")
	_pridej("res://mesto/sklo.tscn")
	(_pridej("res://zivot/para.tscn") as Node3D).position = Vector3(4.10, 0.755, -4.06)  # hrnek na psacím stole
	_pridej("res://zivot/prach.tscn")
	_pridej("res://zivot/ladeni.tscn")
	hrac = _postava("hrac")
	karel = _postava("karel")
	hud = _pridej("res://hud/hud.tscn")
	pocitac = _pridej("res://pocitac/pocitac.tscn") as Pocitac
	zrcadlo.material = byt.podlaha
	(byt.casti["obrazovka"].get_surface_override_material(0) as ShaderMaterial).set_shader_parameter("svit", 2.6)

	var ulozene := _nacti()
	hra = Hra.nacti(ulozene.get("hra")) if ulozene else null
	if not hra: hra = Hra.new()
	add_child(most)
	pocitac.most = most
	ovladani.postava = hrac
	ovladani.kamera = kamera
	ovladani.karel = karel
	ovladani.zidle = byt.casti["židle"]
	add_child(ovladani)
	var misto := StringName(str(ulozene.get("misto", "pocitac")))
	ovladani.umisti(misto if Mista.SEZNAM.has(misto) and misto != &"karel" else &"pocitac")
	hra.zmena.connect(func() -> void: _zmeneno = true)

	for v: Array in [["hra", hra], ["most", most], ["hud", hud], ["kamera", kamera], ["byt", byt], ["hrac", hrac], ["karel", karel], ["ovladani", ovladani], ["pocitac", pocitac]]:
		rezie.set(v[0], v[1])
	rezie.uloz_hned.connect(uloz)
	add_child(rezie)
	rezie.zacni()
	hud.akce_mista.connect(_nabidka_pauzy)
	hud.nastav({"jmeno": "Patrik", "rychlost": 1, "teplota": 8})
	if ulozene.is_empty(): hud.napoveda_ovladani(true)
	lampy_sviti = 1.0 if hra.sviti else 0.0
	_svetlo(rezie.cas)


func _ostrost() -> void:
	var v := get_window().size
	get_viewport().scaling_3d_scale = 0.67 if v.x * v.y > VELKY_OBRAZ else 0.77


func _pridej(cesta: String) -> Node:
	var n: Node = (load(cesta) as PackedScene).instantiate()
	add_child(n)
	return n


func _postava(kdo: String) -> Postava:
	var p: Postava = (load("res://postavy/postava.tscn") as PackedScene).instantiate()
	p.kdo = kdo
	add_child(p)
	return p


func _process(delta: float) -> void:
	lampy_sviti = move_toward(lampy_sviti, 1.0 if hra.sviti else 0.0, delta * 4.0)
	_svetlo(rezie.cas)
	zrcadlo.sleduj(kamera)
	Zastin.nastav(hrac.koule() + karel.koule())
	_ulozit_za -= delta
	if _zmeneno and _ulozit_za <= 0.0: uloz()


## Světlo z okna podle hodiny: ve dne šedé a silné, večer modré, v noci skoro žádné.
func _svetlo(cas: float) -> void:
	var h := foto_hodina if foto_hodina >= 0.0 else fmod(cas, Hra.DEN) / 60.0
	var d := clampf(sin((h - 6.0) / 13.0 * PI) * 1.6, 0.0, 1.0) if h > 6.0 and h < 19.0 else 0.0
	var soumrak := clampf(1.0 - absf(h - 19.2) / 3.0, 0.0, 1.0)
	var okno := Vector3(0.22, 0.24, 0.30) + Vector3(0.82, 0.80, 0.74) * soumrak + Vector3(21.0, 14.5, 9.0) * d
	RenderingServer.global_shader_parameter_set("svetlo_okno", okno)
	RenderingServer.global_shader_parameter_set("svetlo_lampy", Vector3.ONE * lampy_sviti)
	byt.sila_svetel("lampy", lampy_sviti)
	byt.sila_svetel("okno", (0.25 + soumrak * 0.75) * (1.0 - d))
	if int(h * 60.0) != _posledni_minuta:
		_posledni_minuta = int(h * 60.0)
		mesto.call("nastav_cas", h)


# ---------------------------------------------------------------- ukládání

func uloz() -> void:
	_zmeneno = false
	_ulozit_za = UKLADAT_PO
	var docasny := ULOZENO + ".nove"
	var f := FileAccess.open(docasny, FileAccess.WRITE)
	if not f: return push_error("Hru nejde uložit: %s" % error_string(FileAccess.get_open_error()))
	f.store_string(JSON.stringify({"hra": hra.uloz(), "misto": String(ovladani.kde) if ovladani.kde else "pocitac"}))
	f.close()
	# Přejmenování je najednou, takže výpadek uprostřed nechá buď starý, nebo nový soubor.
	DirAccess.rename_absolute(docasny, ULOZENO)


func _nacti() -> Dictionary:
	if not FileAccess.file_exists(ULOZENO): return {}
	var d: Variant = JSON.parse_string(FileAccess.get_file_as_string(ULOZENO))
	if d is Dictionary and Hra.nacti(d.get("hra")): return d
	DirAccess.rename_absolute(ULOZENO, "%s.necitelny-%d" % [ULOZENO, int(Time.get_unix_time_from_system())])
	return {}


func _notification(co: int) -> void:
	if co == NOTIFICATION_WM_CLOSE_REQUEST and hra: uloz()


func _nova_hra() -> void:
	if not most.bezi: most.znovu()
	most.cas = {}  # servery začnou znovu v pondělí večer, ne dnes
	var o := await most.zeptej_se({"co": "nova_hra"})
	# Smazat jen byt by nechalo v počítači hotové mise.
	if not o.ok: return hud.oznam("Nová hra nejde založit, všechno zůstalo, jak bylo. %s" % o.chyba, "spatne")
	DirAccess.rename_absolute(ULOZENO, ULOZENO + ".predchozi")
	get_tree().reload_current_scene()


# ---------------------------------------------------------------- klávesy

func _unhandled_key_input(e: InputEvent) -> void:
	if not e.is_pressed() or e.is_echo(): return
	match (e as InputEventKey).keycode:
		KEY_F11: DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED if DisplayServer.window_get_mode() == DisplayServer.WINDOW_MODE_FULLSCREEN else DisplayServer.WINDOW_MODE_FULLSCREEN)
		KEY_ESCAPE:
			# Ve spánku ani v rozhovoru by nabídka nebyla vidět, nebo by brala klávesy odpovědím.
			if rezie.rezim == Rezie.Rezim.BYT: _pauza([["pokracovat", "Hrát dál"], ["znovu", "Začít celou hru znovu"], ["konec", "Uložit a skončit"]])


func _pauza(moznosti: Array) -> void:
	var radky: Array[Dictionary] = []
	for m: Array in moznosti: radky.append({"id": StringName(m[0]), "nazev": m[1], "minut": 0, "jde": true, "duvod": ""})
	hud.nabidka("Pauza", radky, get_viewport().get_visible_rect().size * Vector2(0.42, 0.45))


func _nabidka_pauzy(id: Variant) -> void:
	match id:
		&"znovu": _pauza([["pokracovat", "Ne, hrát dál"], ["opravdu", "Ano, smazat postup v bytě i na serverech"]])
		&"opravdu": _nova_hra()
		&"konec":
			uloz()
			get_tree().quit()


# ---------------------------------------------------------------- focení

func na_fotku() -> void:
	rezie.rychlost = 0


func foto_zhasnuto() -> void:
	rezie.rychlost = 0
	hra.sviti = false


func foto_den() -> void:
	rezie.rychlost = 0
	foto_hodina = 12.5
	hra.sviti = false
