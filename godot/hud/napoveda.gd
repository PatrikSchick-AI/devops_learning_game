extends MarginContainer
## Malá karta s ovládáním. Na začátku hry zmizí chvíli po prvním kroku, F1 ji kdykoli vrátí.

const Styl := preload("res://hud/styl.gd")
const Sklo := preload("res://hud/sklo.gd")

const OVLADANI: Array[Array] = [
	["Levé tlačítko", "jít a použít věc"],
	["W A S D, šipky", "chodit"],
	["Pravé tlačítko", "otočit pohled"],
	["Kolečko, Home", "přiblížit, vrátit pohled"],
	["E", "promluvit, použít"],
	["1 až 8", "počítač, telefon a další"],
	["Mezerník", "zastavit čas"],
	["M", "vypnout a zapnout zvuk"],
	["F1", "ukázat tuhle kartu"],
]
## Kolik vteřin po prvním kroku karta ještě vydrží, ať ji jde dočíst.
const DOZVUK := 4.0

var otevreno := false
var _zbyva := INF


func _ready() -> void:
	for strana: String in ["left", "top", "right", "bottom"]:
		add_theme_constant_override("margin_" + strana, 16)
	mouse_filter = Control.MOUSE_FILTER_STOP  # kontejner jinak kliknutí do okraje pustí do bytu
	Sklo.new(14.0).podloz(self)
	var mrizka := GridContainer.new()
	mrizka.columns = 2
	mrizka.add_theme_constant_override("h_separation", 16)
	mrizka.add_theme_constant_override("v_separation", 6)
	for r in OVLADANI:
		mrizka.add_child(Styl.odstavec(r[0], 134.0, 17, Styl.MATA, Styl.tucne()))
		mrizka.add_child(Styl.odstavec(r[1], 200.0, 17, Styl.TEXT))
	add_child(mrizka)
	visible = false


func ukaz(viditelne: bool, zmizi_sama: bool) -> void:
	set_process(false)
	_zbyva = DOZVUK if zmizi_sama else INF
	if viditelne != otevreno:
		otevreno = viditelne
		Styl.prolni(self, viditelne)


## Hráč udělal první krok.
func krok() -> void:
	set_process(otevreno and _zbyva != INF)


func _process(delta: float) -> void:
	_zbyva -= delta
	if _zbyva <= 0.0:
		ukaz(false, false)
