class_name Hudba
extends Node
## Hudba na pozadí: dva přehrávače, mezi kterými se skladby prolínají, takže mezi nimi není ticho ani střih.

## Začala hrát další skladba.
signal hraje(skladba: StringName)

const SKLADBY: Dictionary[StringName, Array] = {
	&"den": [&"den_blue_skies", &"den_new_shoes", &"den_dream_pop", &"den_opinions", &"den_city_in_the_rearview"],
	&"noc": [&"noc_winter_blues", &"noc_fire_place", &"noc_love", &"noc_boredom", &"noc_small_towns", &"noc_yesterday"],
}
const PROLNUTI := 5.0
## Herní čas může běžet dvanáctkrát rychleji. Rozehraná skladba proto před střídáním dne a noci hraje aspoň takhle dlouho.
const NEJMENE := 60.0
## O kolik se za vteřinu změní hlasitost při ztlumení.
const ZTLUMENI := 0.25

## Která sada má hrát: den nebo noc.
var nalada := &"noc"
## Cílová hlasitost, 1 je plná síla souboru.
var sila := 0.5
## Hráč spí. Hudba plynule zmizí a po probuzení začne nová.
var ticho := false

var _prehravace: Array[AudioStreamPlayer] = []
var _podil: Array[float] = [0.0, 0.0]
var _ted := 0
var _sila := 0.0
var _hraje := &""
var _nacita := &""
## Zamíchané jednou po spuštění, pak se točí dokola. Skladba se tak vrátí, až zazní všechny ostatní.
var _poradi := SKLADBY.duplicate(true)


func _ready() -> void:
	for sada: StringName in _poradi: _poradi[sada].shuffle()
	for i in 2:
		var p := AudioStreamPlayer.new()
		p.bus = &"Hudba"
		add_child(p)
		_prehravace.append(p)


func _process(delta: float) -> void:
	_sila = move_toward(_sila, 0.0 if ticho else sila, ZTLUMENI * delta)
	for i in 2:
		_podil[i] = move_toward(_podil[i], 1.0 if i == _ted else 0.0, delta / PROLNUTI)
		# Součet výkonů obou skladeb zůstává stejný, uprostřed prolnutí hudba neklesne.
		zesil(_prehravace[i], sin(_podil[i] * PI * 0.5) * _sila)
		if _prehravace[i].playing and (ticho and _sila == 0.0 or i != _ted and _podil[i] == 0.0): _prehravace[i].stop()
	if not ticho and _ma_se_vystridat(): _dalsi()


## Zapíše jen změnu. Hlasitost přepisovaná v každém snímku dokáže v Godotu 4.8 shodit vlákno, které míchá zvuk:
## v pokusu mimo hru spadly 2 běhy ze 13, se zápisem jen při změně žádný (LIN-366, checkpoint 3).
static func zesil(p: AudioStreamPlayer, sila_zvuku: float) -> void:
	if not is_equal_approx(p.volume_linear, sila_zvuku): p.volume_linear = sila_zvuku


func _ma_se_vystridat() -> bool:
	var p := _prehravace[_ted]
	if not p.playing: return true
	var kde := p.get_playback_position()
	return p.stream.get_length() - kde <= PROLNUTI or kde >= NEJMENE and _hraje not in SKLADBY[nalada]


## Skladba se načítá stranou, aby se kvůli ní obraz nezasekl.
func _dalsi() -> void:
	if not _nacita:
		_nacita = _poradi[nalada].pop_front()
		_poradi[nalada].append(_nacita)
		ResourceLoader.load_threaded_request(_cesta(_nacita))
	if ResourceLoader.load_threaded_get_status(_cesta(_nacita)) == ResourceLoader.THREAD_LOAD_IN_PROGRESS: return
	var skladba := ResourceLoader.load_threaded_get(_cesta(_nacita)) as AudioStream
	_hraje = _nacita
	_nacita = &""
	if not skladba: return set_process(false)  # soubory hry nejsou celé, bez hudby jde hrát dál
	# Po tichu není co prolínat, začátek skladby zazní rovnou.
	var z_ticha := not _prehravace[_ted].playing
	_ted = 1 - _ted
	_podil[_ted] = 1.0 if z_ticha else 0.0
	_prehravace[_ted].stream = skladba
	_prehravace[_ted].volume_linear = _podil[_ted] * _sila
	_prehravace[_ted].play()
	hraje.emit(_hraje)


func _cesta(skladba: StringName) -> String:
	return "res://zvuk/hudba/%s.ogg" % skladba
