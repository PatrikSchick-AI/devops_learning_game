extends "res://nastroje/vstupy.gd"
## Uložení na opravdu plném disku. Pouští ji zkouska_disku.sh, který složku dat dá na disk o velikosti 512 kB.


func zkouska() -> void:
	await spust()
	over("na volný disk se uloží", h.uloz())
	var na_disku := FileAccess.get_file_as_string("user://zivot.json")
	var plno := FileAccess.open("user://plno", FileAccess.WRITE)
	for i in 1024: plno.store_string("x".repeat(1024))
	plno.close()
	hra.tik(30.0)
	over("na plném disku uloz() přizná chybu", not h.uloz())
	over("a předchozí postup zůstane celý", na_disku and FileAccess.get_file_as_string("user://zivot.json") == na_disku)
	DirAccess.remove_absolute("user://plno")
	over("po uvolnění místa se zase uloží", h.uloz() and FileAccess.get_file_as_string("user://zivot.json") != na_disku)
	konec()
