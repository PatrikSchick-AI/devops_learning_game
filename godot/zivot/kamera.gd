class_name Kamera
extends Camera3D
## Kamera bytu: téměř pevný záběr, který se dá trochu natočit a přiblížit.
## Všechno tlumí kriticky tlumená pružina, takže pohyb nezávisí na snímkové frekvenci.

const VYCHOZI_POLOHA := Vector3(2.86, 3.12, 3.2)
const VYCHOZI_CIL := Vector3(2.9, 1.2, -1.95)
const ZORNY_UHEL := 33.2
const ROZOSTRENI := 0.05

@export_group("Meze")
@export var mez_vodorovne := 12.0 ## stupně na obě strany
@export var mez_dolu := -6.0 ## stupně
@export var mez_nahoru := 8.0 ## stupně
@export var priblizeni_min := 0.55 ## podíl výchozí vzdálenosti
@export var priblizeni_max := 1.05
@export var mez_posunu := Vector3(1.6, 0.8, 1.2) ## o kolik se smí cíl posunout za kurzorem

@export_group("Ovládání")
@export var ovladani := true
@export var citlivost := 40.0 ## stupně na tažení přes výšku okna
@export var krok_kolecka := 0.07
@export var tuhost := 9.0 ## větší = rychlejší dojezd
@export var dychani := 0.003 ## amplituda v metrech, 0 vypne

var _chce_uhel := Vector2.ZERO # x vodorovně, y svisle, ve stupních
var _chce_priblizeni := 1.0
var _chce_posun := Vector3.ZERO
var _uhel := Vector2.ZERO
var _priblizeni := 1.0
var _posun := Vector3.ZERO
var _rychlost_uhlu := Vector2.ZERO
var _rychlost_priblizeni := 0.0
var _rychlost_posunu := Vector3.ZERO
var _cas := 0.0
var _detail := Transform3D.IDENTITY
var _podil_detailu := 0.0
var _prejezd: Tween


func _ready() -> void:
	keep_aspect = Camera3D.KEEP_HEIGHT
	fov = ZORNY_UHEL
	_umisti()


func _unhandled_input(udalost: InputEvent) -> void:
	if not ovladani:
		return
	var pohyb := udalost as InputEventMouseMotion
	if pohyb and pohyb.button_mask & (MOUSE_BUTTON_MASK_RIGHT | MOUSE_BUTTON_MASK_MIDDLE):
		var vyska := maxf(get_viewport().get_visible_rect().size.y, 1.0)
		# Scéna jde za myší, proto kamera obíhá na opačnou stranu.
		otoc(Vector2(-pohyb.relative.x, pohyb.relative.y) * citlivost / vyska)
		return
	var tlacitko := udalost as InputEventMouseButton
	if tlacitko and tlacitko.pressed:
		var sila := tlacitko.factor if tlacitko.factor > 0.0 else 1.0
		if tlacitko.button_index == MOUSE_BUTTON_WHEEL_UP:
			priblizit(-krok_kolecka * sila, tlacitko.position)
		elif tlacitko.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			priblizit(krok_kolecka * sila, tlacitko.position)
		return
	var klavesa := udalost as InputEventKey
	if klavesa and klavesa.pressed and not klavesa.echo and klavesa.keycode == KEY_HOME:
		vrat_vychozi()


## Pootočí kolem cíle o daný počet stupňů (x vodorovně, y kladné nahoru).
func otoc(stupne: Vector2) -> void:
	_chce_uhel.x = clampf(_chce_uhel.x + stupne.x, -mez_vodorovne, mez_vodorovne)
	_chce_uhel.y = clampf(_chce_uhel.y + stupne.y, mez_dolu, mez_nahoru)


## Změní vzdálenost (záporně = blíž) směrem k bodu pod kurzorem v souřadnicích okna.
func priblizit(zmena: float, kurzor: Vector2) -> void:
	var drive := _chce_priblizeni
	_chce_priblizeni = clampf(drive + zmena, priblizeni_min, priblizeni_max)
	if _chce_priblizeni >= 1.0:
		_chce_posun = Vector3.ZERO
	elif _chce_priblizeni < drive:
		# Bod pod kurzorem hledáme v rovině cíle kolmé k pohledu: nepotřebuje fyziku.
		var cil := VYCHOZI_CIL + _chce_posun
		var pred := -global_transform.basis.z
		var rovina := Plane(pred, cil)
		var bod: Variant = rovina.intersects_ray(project_ray_origin(kurzor), project_ray_normal(kurzor))
		if bod != null:
			var podil := 1.0 - _chce_priblizeni / drive
			_chce_posun = (_chce_posun + ((bod as Vector3) - cil) * podil).clamp(-mez_posunu, mez_posunu)
	else:
		# Při oddalování se posun vrací úměrně, v plné vzdálenosti je nulový.
		_chce_posun *= (1.0 - _chce_priblizeni) / (1.0 - drive)


## Plynule vrátí výchozí pohled (klávesa Home).
func vrat_vychozi() -> void:
	_chce_uhel = Vector2.ZERO
	_chce_priblizeni = 1.0
	_chce_posun = Vector3.ZERO


## Najede na zblízka zadaný záběr (třeba na monitor). Ovládání mezitím stojí. Vrací Tween, na jehož konec jde počkat.
func najed(odkud: Vector3, kam: Vector3, doba := 0.9) -> Tween:
	ovladani = false
	_detail = Transform3D(Basis.IDENTITY, odkud).looking_at(kam)
	return _prejed(1.0, doba)


## Vrátí se ze záběru zblízka do bytu.
func odjed(doba := 0.8) -> Tween:
	var t := _prejed(0.0, doba)
	t.tween_callback(func() -> void: ovladani = true)
	return t


func _prejed(podil: float, doba: float) -> Tween:
	if _prejezd: _prejezd.kill()
	_prejezd = create_tween().set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_IN_OUT)
	_prejezd.tween_property(self, "_podil_detailu", podil, doba)
	return _prejezd


func _process(delta: float) -> void:
	_cas += delta
	# Přesné řešení kriticky tlumené pružiny pro libovolně dlouhý krok.
	var utlum := exp(-tuhost * delta)

	var x2 := _uhel - _chce_uhel
	var t2 := (_rychlost_uhlu + x2 * tuhost) * delta
	_rychlost_uhlu = (_rychlost_uhlu - t2 * tuhost) * utlum
	_uhel = _chce_uhel + (x2 + t2) * utlum

	var x1 := _priblizeni - _chce_priblizeni
	var t1 := (_rychlost_priblizeni + x1 * tuhost) * delta
	_rychlost_priblizeni = (_rychlost_priblizeni - t1 * tuhost) * utlum
	_priblizeni = _chce_priblizeni + (x1 + t1) * utlum

	var x3 := _posun - _chce_posun
	var t3 := (_rychlost_posunu + x3 * tuhost) * delta
	_rychlost_posunu = (_rychlost_posunu - t3 * tuhost) * utlum
	_posun = _chce_posun + (x3 + t3) * utlum

	_umisti()


func _umisti() -> void:
	var cil := VYCHOZI_CIL + _posun
	var rameno := VYCHOZI_POLOHA - VYCHOZI_CIL
	var delka := rameno.length() * _priblizeni
	var azimut := atan2(rameno.x, rameno.z) + deg_to_rad(_uhel.x)
	var vyska := asin(rameno.y / rameno.length()) + deg_to_rad(_uhel.y)
	var misto := cil + Vector3(sin(azimut) * cos(vyska), sin(vyska), cos(azimut) * cos(vyska)) * delka
	# Dýchání: pomalé, neperiodicky působící vlnění o pár milimetrech.
	misto += Vector3(
		sin(_cas * 0.43) * 0.6 + sin(_cas * 0.71 + 1.3) * 0.4,
		sin(_cas * 1.25) * 0.7 + sin(_cas * 0.53 + 2.1) * 0.3,
		sin(_cas * 0.31 + 0.7) * 0.5) * dychani
	look_at_from_position(misto, cil)
	if _podil_detailu > 0.0: global_transform = global_transform.interpolate_with(_detail, _podil_detailu)
	# Rozostřené popředí patří k pohledu na celý byt, zblízka by rozmazalo i monitor.
	if attributes: attributes.set("dof_blur_amount", ROZOSTRENI * (1.0 - _podil_detailu))
