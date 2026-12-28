extends "res://nastroje/zaklad.gd"
## Základ všeho, co si samo spustí celou hru. Ukládá do vlastní složky vedle té hráčovy a začíná vždycky od nuly.
## Zkoušky pouští zkus.sh.

const JMENO := "LOCALHOST zkouška"
const R := Rezie.Rezim

var h: Node
var hra: Hra
var rezie: Rezie
var hud: Node
var ovladani: Ovladani
var most: Most
var hrac: Node3D
var karel: Node3D
var pocitac: Pocitac


func _initialize() -> void:
	# Pod jiným jménem hry je `user://` jiná složka, ať je XDG_DATA_HOME nastavená jakkoli.
	ProjectSettings.set_setting("application/config/name", JMENO)
	var data := OS.get_user_data_dir()
	if data.get_file() != JMENO or DirAccess.make_dir_recursive_absolute(data) != OK:
		printerr("Zkouška nemá kam ukládat, vlastní složku %s nejde založit." % data)
		return quit(2)
	for soubor in DirAccess.get_files_at(data): DirAccess.remove_absolute(data.path_join(soubor))
	zkouska()


## Přepíše ji každá zkouška i každé měření.
func zkouska() -> void:
	pass


func spust() -> void:
	h = (load("res://hlavni.tscn") as PackedScene).instantiate()
	root.add_child(h)
	current_scene = h
	await cekej(40)
	zname()


## Ohlásí jméno každého zvuku děje, který se opravdu rozehrál. Ptá se samotných přehrávačů, co a jestli hrají a jestli nejsou ztlumené.
func poslouchej(zvuk: Zvuk, zaznelo: Callable) -> void:
	var cislo := RegEx.create_from_string("_\\d+$")
	var hraje := func(p: Node) -> bool: return is_instance_valid(p) and p.get("playing") and p.get("stream") != null and p.get("volume_db") > -30.0 and p.get("bus") == &"Zvuky"
	var ohlas := func(p: Node) -> void: zaznelo.call(StringName(cislo.sub((p.get("stream") as Resource).resource_path.get_file().get_basename(), "")))
	# Až na konci snímku, při přidání do scény přehrávač ještě nehraje.
	zvuk.child_entered_tree.connect(func(p: Node) -> void:
		if hraje.call(p): ohlas.call(p), CONNECT_DEFERRED)
	var smycky := {}
	process_frame.connect(func() -> void:
		if not is_instance_valid(zvuk): return
		for p: AudioStreamPlayer in zvuk._smycky.values():
			var ted: bool = hraje.call(p)
			if ted and not smycky.get(p, false): ohlas.call(p)
			smycky[p] = ted)


## Po nové hře je celá scéna nová, tak se musí najít znovu.
func zname() -> void:
	for co: String in ["hra", "rezie", "hud", "ovladani", "most", "hrac", "karel", "pocitac"]: set(co, h.get(co))


func v_byte() -> bool:
	return rezie.rezim == R.BYT


## Klikne na bod ve světě tam, kde ho vidí kamera. Vstup chce body okna, kamera počítá v bodech rozhraní.
func klik_svet(bod: Vector3) -> void:
	await klik(root.get_final_transform() * (h.get("kamera") as Camera3D).unproject_position(bod))


## Dojde k místu a počká, až se tam otevře nabídka.
func dojdi(misto: StringName) -> bool:
	ovladani.jdi_k(misto)
	var dosel := await az(func() -> bool: return ovladani.kde == misto)
	await cekej(20)
	return dosel


## Vybere v nabídce místa činnost klávesou s jejím číslem.
func vyber(misto: StringName, id: StringName) -> void:
	await klavesa((KEY_1 + hra.mozne_akce(misto).map(func(a: Dictionary) -> StringName: return a.id).find(id)) as Key)


## Od terminálu zpátky do bytu, Escapem jako hráč. Vrátí, jestli tam postava je.
func od_pocitace() -> bool:
	for i in 4:
		if not pocitac.je_otevreny: break
		await klavesa(KEY_ESCAPE)
		await cekej(10)
	return await az(v_byte)


## Odklikává věty rozhovoru, než podmínka začne platit.
func odklepej(hotovo: Callable) -> bool:
	return await az(func() -> bool:
		if hotovo.call(): return true
		if Engine.get_process_frames() % 6 == 0: klavesa(KEY_SPACE)
		return false, 60.0)


func je_voleb(kolik: int) -> bool:
	return rezie._volby.size() == kolik


func po_rozhovoru() -> bool:
	return rezie.rezim != R.ROZHOVOR


## Rychlejší odpověď na smazání postupu hra bere jako druhou půlku dvojkliku.
func rozmysli_se() -> void:
	await create_timer(0.7, true, false, true).timeout


## Dohraje rozehranou misi podle pátého stupně nápovědy, tedy podle toho, co vidí i hráč. Vrátí, jestli je hotová.
func dohraj_misi() -> bool:
	for i in 60:
		if most.stav.mise.faze != "run": break
		var ted: Dictionary = most.stav.mise.ted
		if ted.stupen < 5:
			await most.zeptej_se({"co": "napoveda", "id": ted.id})
			continue
		for akce: Dictionary in ted.reseni:
			await most.zeptej_se({"co": "preruseni"} if akce.get("klavesy") else {"co": "odpoved" if most.stav.terminal.otazka else "radek", "text": akce.prikaz})
			if akce.get("soubor"):
				await most.zeptej_se({"co": "uloz_soubor", "text": akce.obsah})
				await most.zeptej_se({"co": "zavri_editor"})
			if most.stav.mise.faze != "run" or most.stav.mise.ted.id != ted.id: break
	return most.stav.mise.faze == "done"


func texty(koren: Node) -> String:
	var ven: PackedStringArray = []
	for n in koren.find_children("*", "Label", true, false) + koren.find_children("*", "RichTextLabel", true, false):
		if (n as CanvasItem).is_visible_in_tree(): ven.append(n.get_parsed_text() if n is RichTextLabel else n.text)
	return "\n".join(ven)
