extends VBoxContainer
## Sloupec řádků ovládaný myší i klávesami. Vybrat jde jen řádek, který něco udělá.

const Styl := preload("res://hud/styl.gd")
const Radek := preload("res://hud/radek.gd")

signal vybrano(index: int)
signal potvrzeno(index: int)

## Nabídky zvýrazní řádek už pod myší; v panelu výběr mění obsah detailu, tam rozhoduje až kliknutí.
var mysi_vybira := true
var vybrany := -1


func _init() -> void:
	add_theme_constant_override("separation", 8)
	mouse_filter = Control.MOUSE_FILTER_IGNORE


func napln(data: Array[Dictionary], sirka: float) -> void:
	Styl.smaz_deti(self)
	vybrany = -1
	for i in data.size():
		var r := Radek.new(data[i], sirka)
		add_child(r)
		r.pressed.connect(func() -> void:
			vyber(i)
			potvrzeno.emit(i))
		if mysi_vybira:
			r.mouse_entered.connect(vyber.bind(i))


func radky() -> Array[Radek]:
	var ven: Array[Radek] = []
	ven.assign(get_children())
	return ven


func vyber(index: int) -> void:
	var r := radky()
	if index < 0 or index >= r.size() or r[index].disabled or index == vybrany:
		return
	if vybrany >= 0:
		r[vybrany].vybrany = false
	vybrany = index
	r[index].vybrany = true
	vybrano.emit(index)


## Další řádek daným směrem, který jde vybrat; na konci se zastaví.
func posun(smer: int) -> void:
	var r := radky()
	var i := vybrany + smer if vybrany >= 0 else (0 if smer > 0 else r.size() - 1)
	while i >= 0 and i < r.size():
		if not r[i].disabled:
			vyber(i)
			return
		i += smer


func potvrd(index: int = vybrany) -> void:
	var r := radky()
	if index >= 0 and index < r.size() and not r[index].disabled:
		vyber(index)
		potvrzeno.emit(index)
