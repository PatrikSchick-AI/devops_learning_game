extends MarginContainer
## Malá nabídka u věci, která nabízí víc činností.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")
const Seznam := preload("res://hud/seznam.gd")

signal vybrano(id: Variant)

const SIRKA := 330.0

var otevreno := false
var _sloupec := VBoxContainer.new()
var _seznam := Seznam.new()
var _nadpis: Label
var _ids: Array = []


func _ready() -> void:
	for strana: String in ["left", "top", "right", "bottom"]:
		add_theme_constant_override("margin_" + strana, 14)
	Sklo.new(16.0).podloz(self)
	mouse_filter = Control.MOUSE_FILTER_STOP  # kontejner jinak kliknutí do okraje pustí do bytu
	_sloupec.add_theme_constant_override("separation", 10)
	add_child(_sloupec)
	_sloupec.add_child(_seznam)
	_seznam.potvrzeno.connect(func(i: int) -> void:
		zavri()
		vybrano.emit(_ids[i]))
	visible = false


func otevri(misto: String, moznosti: Array[Dictionary]) -> void:
	if _nadpis:
		_sloupec.remove_child(_nadpis)
		_nadpis.queue_free()
	_nadpis = Styl.odstavec(misto, SIRKA, 20, Styl.ZLUTA, Styl.tucne())
	_sloupec.add_child(_nadpis)
	_sloupec.move_child(_nadpis, 0)
	_ids = moznosti.map(func(m: Dictionary) -> Variant: return m.get("id"))
	var radky: Array[Dictionary] = []
	for i in moznosti.size():
		var m := moznosti[i]
		var jde: bool = m.get("jde", true)
		radky.append({"klavesa": str(i + 1), "nadpis": m.get("nazev", ""), "vpravo": _delka(int(m.get("minut", 0))), "barva": Styl.TLUMENY,
			"jde": jde, "podnadpis": "" if jde else m.get("duvod", "")})
	_seznam.napln(radky, SIRKA)
	_seznam.posun(1)
	reset_size()
	otevreno = true
	Styl.prolni(self, true)


func zavri() -> void:
	otevreno = false
	Styl.prolni(self, false)


func nabizi(id: Variant) -> bool:
	return otevreno and id in _ids


func klavesa(kod: Key, cislo: int) -> bool:
	if cislo > 0:
		_seznam.potvrd(cislo - 1)
		return true
	match kod:
		KEY_ESCAPE: zavri()
		KEY_UP: _seznam.posun(-1)
		KEY_DOWN: _seznam.posun(1)
		KEY_ENTER, KEY_KP_ENTER, KEY_E: _seznam.potvrd()
		_: return false
	return true


func _delka(minut: int) -> String:
	@warning_ignore("integer_division")
	var hodin := minut / 60
	return " ".join(PackedStringArray([("%d h" % hodin) if hodin else "", ("%d min" % (minut % 60)) if minut % 60 else ""])).strip_edges()
