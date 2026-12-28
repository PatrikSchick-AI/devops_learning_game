extends "res://nastroje/vstupy.gd"
## Skladby na sebe navazují bez ticha a žádná nehraje dvakrát po sobě.
##   XDG_DATA_HOME=$(mktemp -d) godot --headless --path godot -s res://nastroje/zkouska_hudby.gd [-- <minut> <soubor>]
## Bez parametrů přeskakuje ke konci skladeb a hotová je za tři minuty. S nimi hraje celou dobu doopravdy
## a výstup hudby uloží jako stereo f32 44,1 kHz, ať v něm jde hledat lupnutí.

## Tišší desetina vteřiny (dB) se počítá jako ticho.
const TICHO := -55.0
const DESETINA := 4410

var hudba: Hudba
var hralo: Array[StringName] = []
var _zachyt := AudioEffectCapture.new()
var _soubor: FileAccess
var _tise := 0
var _nejdelsi_ticho := 0
var _mereno := 0
var _nezapsano := 0


func zkouska() -> void:
	Engine.max_fps = 60
	var a := OS.get_cmdline_user_args()
	if a.size() == 2:
		_soubor = FileAccess.open(a[1], FileAccess.WRITE)
		if not _soubor:
			printerr("Záznam nejde uložit do %s: %s" % [a[1], error_string(FileAccess.get_open_error())])
			return quit(2)
	_zachyt.buffer_length = 3.0
	AudioServer.add_bus_effect(AudioServer.get_bus_index(&"Hudba"), _zachyt)
	await spust()
	hudba = h.get("zvuk").hudba
	hudba.hraje.connect(func(s: StringName) -> void:
		print("HRA hraje %s v %d s" % [s, _mereno / 10])
		hralo.append(s))
	rezie.rychlost = 0  # čas stojí, postava za půl hodiny neusne
	hralo.append(hudba._hraje)
	await create_timer(3.0).timeout
	_zachyt.clear_buffer()
	if a.size() == 2: await _doopravdy(a[0].to_float() * 60.0)
	else: await _zkracene()
	var opakovane := range(1, hralo.size()).filter(func(i: int) -> bool: return hralo[i] == hralo[i - 1])
	over("žádná skladba nehraje dvakrát po sobě", opakovane.is_empty(), hralo)
	over("v hudbě není ani půl vteřiny ticha", _nejdelsi_ticho < 5, "%.1f s" % (_nejdelsi_ticho / 10.0))
	over("měření o nic nepřišlo", _zachyt.get_discarded_frames() == 0, _zachyt.get_discarded_frames())
	over("a záznam je celý", _nezapsano == 0, _nezapsano)
	konec()


func _doopravdy(vterin: float) -> void:
	await _hraj_dokud(func() -> bool: return _mereno / 10.0 >= vterin * 0.62)
	hra.cas = Hra.DEN + 10 * 60.0
	await _hraj_dokud(func() -> bool: return _mereno / 10.0 >= vterin)
	over("hrála večerní i denní hudba", String(hralo[0]).begins_with("noc_") and String(hralo[-1]).begins_with("den_"), hralo)


func _zkracene() -> void:
	for i in 8: await _dalsi_skladba()
	over("než se večerní skladby začnou opakovat, zazní všechny", hralo.slice(0, 6).all(func(s: StringName) -> bool: return hralo.slice(0, 6).count(s) == 1 and s in Hudba.SKLADBY[&"noc"]), hralo)
	over("a pak jdou ve stejném pořadí", hralo[6] == hralo[0] and hralo[7] == hralo[1], hralo)
	# Ráno uprostřed skladby: vystřídá se, ale až po chvíli, i kdyby čas běžel dvanáctkrát rychleji.
	var kolik := hralo.size()
	hra.cas = Hra.DEN + 10 * 60.0
	await _hraj_dokud(func() -> bool: return hudba._prehravace[hudba._ted].get_playback_position() > 20.0)
	over("rozehraná skladba se ráno neutne", hralo.size() == kolik, hralo)
	hudba._prehravace[hudba._ted].seek(Hudba.NEJMENE - 2.0)
	await _hraj_dokud(func() -> bool: return hralo.size() > kolik, 10.0)
	over("pak ji vystřídá denní", hralo[-1] in Hudba.SKLADBY[&"den"], hralo)
	for i in 6: await _dalsi_skladba()
	over("přes den hraje jen denní hudba", hralo.slice(kolik).all(func(s: StringName) -> bool: return s in Hudba.SKLADBY[&"den"]), hralo)


func _dalsi_skladba() -> void:
	await _hraj_dokud(func() -> bool: return hudba._podil[1 - hudba._ted] == 0.0)
	var p := hudba._prehravace[hudba._ted]
	var kolik := hralo.size()
	p.seek(p.stream.get_length() - Hudba.PROLNUTI - 3.0)
	await _hraj_dokud(func() -> bool: return hralo.size() > kolik, 12.0)
	over("skladba přejde do další", hralo.size() == kolik + 1, hralo)
	over("a chvíli hrají obě", hudba._prehravace.all(func(x: AudioStreamPlayer) -> bool: return x.playing))


## Průběžně měří hlasitost, dokud podmínka nezačne platit.
func _hraj_dokud(hotovo: Callable, nejvys := INF) -> void:
	var do := _mereno / 10.0 + nejvys
	while not hotovo.call() and _mereno / 10.0 < do:
		await process_frame
		while _zachyt.can_get_buffer(DESETINA):
			var vzorky := _zachyt.get_buffer(DESETINA)
			if _soubor and not _soubor.store_buffer(vzorky.to_byte_array()): _nezapsano += 1
			var sila := 0.0
			for i in range(0, DESETINA, 10): sila += vzorky[i].length_squared()
			_mereno += 1
			_tise = _tise + 1 if linear_to_db(sqrt(sila * 5.0 / DESETINA) + 0.000001) < TICHO else 0
			_nejdelsi_ticho = maxi(_nejdelsi_ticho, _tise)
