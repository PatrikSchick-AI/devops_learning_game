extends Control
## Okno pro tlačítka 2 až 8: vlevo seznam, vpravo detail vybrané položky.

const Styl := preload("res://hud/styl.gd")
const Ram := preload("res://hud/ram.gd")
const Seznam := preload("res://hud/seznam.gd")

signal zavreno

const SIRKA_SEZNAMU := 372.0
const SIRKA_DETAILU := 456.0
## Známé stavy mají vlastní barvu, jiný text se ukáže tak, jak přišel.
const STAVY := {
	"nove": ["nové", Styl.MATA], "aktivni": ["probíhá", Styl.JANTAR], "hotovo": ["hotovo", Styl.TLUMENY],
	"zamceno": ["zamčeno", Styl.TLUMENY], "spatne": ["problém", Styl.CHYBA],
}

var cislo := 0
var _ram: Ram
var _telo := HBoxContainer.new()
var _posun_seznamu := ScrollContainer.new()
var _seznam := Seznam.new()
var _detail := VBoxContainer.new()
var _posun_textu: ScrollContainer
var _polozky: Array = []


func _ready() -> void:
	_ram = Ram.new(size)
	add_child(_ram)
	_ram.zavreno.connect(func() -> void: zavreno.emit())
	_telo.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_telo.add_theme_constant_override("separation", 22)
	_ram.obsah.add_child(_telo)
	Styl.posuvnik(_posun_seznamu)
	_posun_seznamu.custom_minimum_size.x = SIRKA_SEZNAMU + 16.0
	_posun_seznamu.add_child(_seznam)
	_telo.add_child(_posun_seznamu)
	_detail.custom_minimum_size.x = SIRKA_DETAILU
	_detail.add_theme_constant_override("separation", 12)
	_telo.add_child(_detail)
	_seznam.mysi_vybira = false
	_seznam.vybrano.connect(_ukaz_detail)
	visible = false


## Nová data pro otevřený panel nechají vybranou položku i posunutí seznamu, jak byly.
func otevri(id: int, data: Dictionary, ikona: String, barva: Color) -> void:
	var drive: Variant = _id(_seznam.vybrany) if id == cislo and _seznam.vybrany >= 0 else null
	var posun := _posun_seznamu.scroll_vertical if id == cislo else 0
	cislo = id
	_ram.nadepis(str(data.get("titul", "")), str(data.get("popis", "")), ikona, barva)
	_polozky = data.get("polozky", [])
	var radky: Array[Dictionary] = []
	var vybrat := 0
	for i in _polozky.size():
		var p: Dictionary = _polozky[i]
		var stav := _stav(p)
		radky.append({"nadpis": p.get("nadpis", ""), "podnadpis": p.get("podnadpis", ""), "ikona": p.get("ikona", ""),
			"vpravo": stav[0], "barva": stav[1] if stav[0] else barva, "tlumeny": p.get("stav", "") in ["hotovo", "zamceno"], "tucne": p.get("stav", "") == "nove"})
		if drive != null and _id(i) == drive:
			vybrat = i
	_seznam.napln(radky, SIRKA_SEZNAMU)
	_uklid_detail()
	if _polozky.is_empty():
		_detail.add_child(Styl.odstavec(str(data.get("prazdno", "Zatím tu nic není.")), SIRKA_DETAILU, 19, Styl.TLUMENY))
	# Prázdný seznam nepotřebuje levý sloupec, vzkaz pak začíná hned u okraje.
	_posun_seznamu.visible = not _polozky.is_empty()
	_seznam.vyber(vybrat)
	_posun_seznamu.set_deferred("scroll_vertical", posun)
	Styl.prolni(self, true)


func zavri() -> void:
	cislo = 0
	Styl.prolni(self, false)


## Vrátí true, když klávesa panelu patřila.
func klavesa(kod: Key) -> bool:
	match kod:
		KEY_UP, KEY_DOWN:
			_seznam.posun(-1 if kod == KEY_UP else 1)
			if _seznam.vybrany >= 0:
				_posun_seznamu.ensure_control_visible(_seznam.radky()[_seznam.vybrany])
		KEY_PAGEUP, KEY_PAGEDOWN:
			if _posun_textu:
				_posun_textu.scroll_vertical += int(_posun_textu.size.y * 0.8) * (-1 if kod == KEY_PAGEUP else 1)
		# Otevřené okno si je nechá, aby za ním Karel nezačal mluvit.
		KEY_LEFT, KEY_RIGHT, KEY_ENTER, KEY_KP_ENTER, KEY_E: pass
		_:
			return false
	return true


## Položka bez vlastního id se pozná podle pořadí.
func _id(index: int) -> Variant:
	return (_polozky[index] as Dictionary).get("id", index)


func _stav(p: Dictionary) -> Array:
	var s := str(p.get("stav", ""))
	return STAVY.get(s, [s, Styl.TLUMENY])


func _uklid_detail() -> void:
	_posun_textu = null
	Styl.smaz_deti(_detail)


func _ukaz_detail(index: int) -> void:
	_uklid_detail()
	var p: Dictionary = _polozky[index]
	var clanek := VBoxContainer.new()
	clanek.add_theme_constant_override("separation", 10)
	clanek.add_child(Styl.odstavec(str(p.get("nadpis", "")), SIRKA_DETAILU - 16.0, 23, Styl.ZLUTA, Styl.tucne()))
	if p.get("podnadpis", ""):
		clanek.add_child(Styl.odstavec(str(p["podnadpis"]), SIRKA_DETAILU - 16.0, 17, Styl.TLUMENY))
	clanek.add_child(Styl.odstavec(str(p.get("text", "")), SIRKA_DETAILU - 16.0, 19, Styl.TEXT))
	_posun_textu = ScrollContainer.new()
	Styl.posuvnik(_posun_textu)
	_posun_textu.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_posun_textu.add_child(clanek)
	_detail.add_child(_posun_textu)
