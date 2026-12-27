extends Control
## Osm tlačítek dole uprostřed.

const Styl := preload("res://hud/styl.gd")
const Tlacitko := preload("res://hud/tlacitko_akce.gd")

signal vybrano(cislo: int)

const AKCE: Array[Array] = [
	["Počítač", "terminal", "7ff0c0"],
	["Telefon", "smartphone", "7ff0c0"],
	["Zprávy", "mail", "f3ead8"],
	["Úkoly", "clipboard-list", "d9e57a"],
	["Dovednosti", "network", "a5efc6"],
	["Inventář", "backpack", "f5d06a"],
	["Finance", "wallet", "f2b84b"],
	["Vztahy", "users", "f2c766"],
]

var _tlacitka: Array[Tlacitko] = []


func _ready() -> void:
	for i in AKCE.size():
		var t := Tlacitko.new()
		t.name = "Akce%d" % (i + 1)
		t.cislo = i + 1
		t.nazev = AKCE[i][0]
		t.ikona = AKCE[i][1]
		t.barva = Color(AKCE[i][2] as String)
		t.odznak = 1 if i == 2 else 0
		t.position = Vector2(i * 101.0, 0)
		t.size = Vector2(89, 87)
		add_child(t)
		t.pressed.connect(func() -> void: vybrano.emit(i + 1))
		_tlacitka.append(t)


func blikni(cislo: int) -> void:
	_tlacitka[cislo - 1].blikni()


## Zvýrazní tlačítko otevřeného panelu, 0 zhasne všechna.
func zvyrazni(cislo: int) -> void:
	for t in _tlacitka:
		t.aktivni = t.cislo == cislo


func nastav_odznak(cislo: int, pocet: int) -> void:
	_tlacitka[cislo - 1].odznak = pocet
