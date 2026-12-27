extends "res://nastroje/zaklad.gd"
## Základ všeho, co si samo spustí celou hru. Běží jen s vlastní složkou dat (XDG_DATA_HOME), aby nepřepsal
## hráčův postup. Zkoušky pouští zkus.sh.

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
	var data := OS.get_environment("XDG_DATA_HOME").simplify_path()
	if not data.is_absolute_path() or data == OS.get_environment("HOME").path_join(".local/share").simplify_path():
		printerr("Tohle by přepsalo tvůj rozehraný postup. Pusť to s vlastní složkou dat: XDG_DATA_HOME=$(mktemp -d) godot …")
		return quit(2)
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


## Po nové hře je celá scéna nová, tak se musí najít znovu.
func zname() -> void:
	for co: String in ["hra", "rezie", "hud", "ovladani", "most", "hrac", "karel", "pocitac"]: set(co, h.get(co))


func v_byte() -> bool:
	return rezie.rezim == R.BYT


## Klikne na bod ve světě tam, kde ho vidí kamera. Vstup chce body okna, kamera počítá v bodech rozhraní.
func klik_svet(bod: Vector3) -> void:
	await klik(root.get_final_transform() * (h.get("kamera") as Camera3D).unproject_position(bod))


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
