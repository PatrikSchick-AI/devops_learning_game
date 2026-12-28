extends Control
## Pruh nad misí: kolik kroků je hotových a na chvíli oznámení, když se něco povede.
## Oznámení má vlastní místo, takže nikdy nezakryje text, který hráč zrovna čte.

const Styl := preload("res://hud/styl.gd")
const Vzhled := preload("res://pocitac/vzhled.gd")

const UKAZ := 4.0
## Když jich čeká víc, střídají se rychleji.
const UKAZ_RYCHLE := 1.8

var _mise: Dictionary = {}
var _fronta: Array[Dictionary] = []
var _ted: Dictionary = {}
var _zbyva := 0.0
var _zablesk := 0.0


func _ready() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	add_child(Vzhled.sklo())
	set_process(false)


func nastav(mise: Dictionary) -> void:
	_mise = mise
	queue_redraw()


func oznam(nadpis: String, text: String, spatne := false) -> void:
	_fronta.append({"nadpis": nadpis, "text": text, "spatne": spatne})
	set_process(true)


## Odpověď na to, co hráč právě udělal, nečeká, až se vystřídají starší oznámení.
func oznam_hned(nadpis: String, text: String, spatne := false) -> void:
	_fronta.push_front({"nadpis": nadpis, "text": text, "spatne": spatne})
	_zbyva = 0.0
	set_process(true)


## Co je právě vidět, prázdné mimo oznámení.
func text() -> String:
	return "%s: %s" % [_ted.nadpis, _ted.text] if _ted else ""


func zahod() -> void:
	_fronta.clear()
	_ted = {}
	queue_redraw()


func _process(delta: float) -> void:
	_zbyva -= delta
	_zablesk = maxf(0.0, _zablesk - delta * 1.6)
	if _zbyva <= (UKAZ - UKAZ_RYCHLE if _fronta else 0.0):
		_ted = _fronta.pop_front() if _fronta else {}
		_zbyva = UKAZ
		_zablesk = 1.0 if _ted else 0.0
		if _ted.is_empty(): set_process(false)
	queue_redraw()


func _draw() -> void:
	if _ted: _kresli_oznameni()
	elif _mise: _kresli_prubeh()


func _kresli_oznameni() -> void:
	var barva := Styl.CHYBA if _ted.spatne else Styl.MATA
	Styl.pilulka(self, Rect2(Vector2.ZERO, size), 14, Color(barva, 0.12 + 0.3 * _zablesk), Color(barva, 0.85), 2)
	Styl.napis(self, Vector2(18, 21), _ted.nadpis, Vzhled.mono(700), Vzhled.DROBNE, barva)
	if _fronta: Styl.napis(self, Vector2(size.x - 18, 21), "a další %d" % _fronta.size(), Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY, 1)
	Styl.napis(self, Vector2(18, 47), Vzhled.zkrat(_ted.text, Styl.tucne(), 21, size.x - 36.0), Styl.tucne(), 21, Styl.TEXT)


func _kresli_prubeh() -> void:
	var kroky: Array = _mise.get("kroky", [])
	var hotovo := 0
	for krok: Dictionary in kroky:
		if krok.stav == "hotovo": hotovo += 1
	var vlevo := "Konec první kapitoly"
	var vpravo := ""
	var celkem := kroky.size()
	if _mise.faze == "free":
		hotovo = _mise.hvezd
		celkem = _mise.hvezd_celkem
		vpravo = "%d z %d hvězd" % [hotovo, celkem]
	else:
		vlevo = _mise.popisek if _mise.has("popisek") else "Boss" if _mise.cislo == "BOSS" else "Mise " + _mise.cislo
		vpravo = "čeká na start" if _mise.faze == "intro" else "hotová" if _mise.faze == "done" else "krok %d z %d" % [hotovo + 1, celkem]
	Styl.napis(self, Vector2(18, 23), vlevo, Styl.tucne(), Vzhled.BEZNE, Styl.TEXT)
	Styl.napis(self, Vector2(size.x - 18, 23), vpravo, Styl.pismo(), Vzhled.DROBNE, Styl.TLUMENY, 1)
	var sirka := (size.x - 36.0 - (celkem - 1) * 6.0) / celkem
	for i in celkem: Styl.pilulka(self, Rect2(18 + i * (sirka + 6.0), 44, sirka, 8), 4, Styl.MATA if i < hotovo else Color(0.82, 0.88, 0.95, 0.16))
