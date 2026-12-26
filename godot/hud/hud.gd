extends CanvasLayer
## Herní rozhraní. Hlavní scéna volá nastav(), znacky(), rekni() a skryj_rozhovor()
## a poslouchá signály; klávesy 1–8, E, mezerník a H obsluhuje HUD sám.

signal akce(cislo: int)
signal promluvit
signal rychlost_zmenena(krok: int)

const KartaPostavy := preload("res://hud/karta_postavy.gd")
const HorniLista := preload("res://hud/horni_lista.gd")
const Ekonomika := preload("res://hud/ekonomika.gd")
const ListaAkci := preload("res://hud/lista_akci.gd")
const Rozhovor := preload("res://hud/rozhovor.gd")
const Znacky := preload("res://hud/znacky.gd")

@onready var _karta: KartaPostavy = $Koren/KartaPostavy
@onready var _lista: HorniLista = $Koren/HorniLista
@onready var _ekonomika: Ekonomika = $Koren/Ekonomika
@onready var _akce: ListaAkci = $Koren/ListaAkci
@onready var _rozhovor: Rozhovor = $Koren/Rozhovor
@onready var _znacky: Znacky = $Koren/Znacky

## Rychlost, na kterou se vrátí mezerník po pauze.
var _pred_pauzou: int = 1
var _ceka: Dictionary = {}


func _ready() -> void:
	_lista.zvolena_rychlost.connect(_zmen_rychlost)
	_akce.vybrano.connect(func(cislo: int) -> void: akce.emit(cislo))
	_znacky.stisknuta_vyzva.connect(func() -> void: promluvit.emit())
	if not _ceka.is_empty():
		nastav(_ceka)


## Stačí poslat jen klíče, které se změnily.
func nastav(stav: Dictionary) -> void:
	if not is_node_ready():
		_ceka.merge(stav, true)
		return
	_karta.nastav(stav)
	_lista.nastav(stav)
	_ekonomika.nastav(stav)
	if _lista.rychlost > 0:
		_pred_pauzou = _lista.rychlost


func znacky(hrac: Vector2, karel: Vector2, viditelne: bool) -> void:
	_znacky.nastav(hrac, karel, viditelne)


func rekni(kdo: String, text: String) -> void:
	_rozhovor.rekni(kdo, text)


func skryj_rozhovor() -> void:
	_rozhovor.skryj()


## Počet na červeném odznaku tlačítka (0 ho schová).
func nastav_odznak(cislo: int, pocet: int) -> void:
	_akce.nastav_odznak(cislo, pocet)


func _zmen_rychlost(krok: int) -> void:
	if krok == _lista.rychlost:
		return
	if krok > 0:
		_pred_pauzou = krok
	_lista.nastav_rychlost(krok)
	rychlost_zmenena.emit(krok)


func _unhandled_key_input(udalost: InputEvent) -> void:
	var k := udalost as InputEventKey
	if k == null or not k.pressed or k.echo or k.ctrl_pressed or k.alt_pressed or k.meta_pressed:
		return
	# Fyzické kódy: na české klávesnici dává číselná řada bez Shiftu písmena s háčky.
	var kod := k.physical_keycode
	var cislo := 0
	if kod >= KEY_1 and kod <= KEY_8:
		cislo = kod - KEY_1 + 1
	elif kod >= KEY_KP_1 and kod <= KEY_KP_8:
		cislo = kod - KEY_KP_1 + 1
	if cislo > 0:
		_akce.blikni(cislo)
		akce.emit(cislo)
	elif kod == KEY_E:
		# Bez viditelné výzvy není s kým mluvit.
		if not _znacky.vidi:
			return
		promluvit.emit()
	elif kod == KEY_SPACE:
		_zmen_rychlost(0 if _lista.rychlost > 0 else _pred_pauzou)
	elif kod == KEY_H:
		visible = not visible
	else:
		return
	get_viewport().set_input_as_handled()
