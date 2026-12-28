class_name Soubor
extends RefCounted
## Bezpečný zápis malého souboru.


## Zápis vedle a přejmenování: výpadek uprostřed nechá buď starý, nebo nový soubor.
static func zapis(kam: String, text: String) -> Error:
	var docasny := kam + ".nove"
	var f := FileAccess.open(docasny, FileAccess.WRITE)
	if not f: return FileAccess.get_open_error()
	f.store_string(text)
	f.close()
	# Plný disk Godot u krátkého souboru nenahlásí, pozná se až na tom, co na něm opravdu je.
	if FileAccess.get_file_as_string(docasny) != text: return ERR_FILE_CANT_WRITE
	return DirAccess.rename_absolute(docasny, kam)
