extends SceneTree
## Spočítá z geometrie bytu mřížku volné podlahy pro chůzi a uloží ji do pohyb/mrizka.json:
##   godot --headless --path <projekt> -s res://nastroje/prekazky.gd
## Pouští se po každém novém vývozu bytu. Řádky mřížky jdou od okna ke kameře, znaky:
## . volno, , volno, ale leží tam něco na zemi, - moc blízko nábytku, # překáží.

const VYSTUP := "res://pohyb/mrizka.json"
const BUNKA := 0.05
const POLOMER := 0.22
const DO_VYSKY := 1.7
## Všechno, co má překážet, sahá výš než boty na zemi (12 cm).
const OD_VYSKY := 0.13
## Výjimka: ulička mezi postelí a gaučem k jižní straně postele, odkud se do ní lehá (na severní straně je u polštáře naskládaná peřina).
## Od závěsu peřiny ke gauči je v ní jen 31 až 35 cm, ale nad 70 cm od země už je volno na obě strany, takže se tam musí vejít jen nohy.
## Z herní kamery je navíc zakrývá gauč. Jinde platí celý poloměr.
const ULICKA := Rect2(1.0, -1.2, 1.45, 0.25)
const POLOMER_V_ULICCE := 0.095
## Boty se obcházejí, ale nikoho nezastaví. Koberec, ponožky a tričko jsou nižší a chodí se po nich.
const DROBNOSTI_OD := 0.11
const POLOMER_NOHY := 0.12
## Blíž ke kameře už nejsou vidět nohy: za gaučem nemá postava co dělat.
const PREDNI_MEZ := -0.9
## Postavy se hýbou. Dveře taky, místo křídla překáží celý oblouk, který při otevírání opíše.
const PRESKOC: Array[String] = ["hráč", "Karel", "dveře"]
## Odsud se musí dát dojít všude, zbytek podlahy je odříznutý a za volný se nepočítá.
const STRED_POKOJE := Vector2(4.3, -2.6)

var pocatek := Vector2.ZERO
var sirka := 0
var vyska := 0
var prekazi := PackedByteArray()
var lezi := PackedByteArray()
var parkety := PackedByteArray()


func _initialize() -> void:
	var m: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://../smer/scena.json")).mistnost
	pocatek = Vector2(m.zapad, -m.sever)
	sirka = ceili((m.sikma_stena.do[0] - m.zapad) / BUNKA)
	vyska = ceili((m.sever - m.jih) / BUNKA)
	prekazi.resize(sirka * vyska)
	lezi.resize(sirka * vyska)
	parkety.resize(sirka * vyska)
	var byt: Node3D = (load("res://podklady/byt.glb") as PackedScene).instantiate()
	for cast: MeshInstance3D in byt.find_children("*", "MeshInstance3D", true, false):
		var jmeno := String(cast.name).split("_")[0]
		if jmeno in PRESKOC: continue
		for s in cast.mesh.get_surface_count():
			_obtiskni(cast.mesh.surface_get_arrays(s), _poloha(cast), jmeno == "podlaha")
	byt.free()
	_oblouk_dveri(m)
	var radky := _volno()
	var f := FileAccess.open(VYSTUP, FileAccess.WRITE)
	f.store_string(JSON.stringify({"bunka": BUNKA, "x": pocatek.x, "z": pocatek.y, "radky": radky}, "\t", false) + "\n")
	print("PREKAZKY %d x %d buněk, volno %.1f m2" % [sirka, vyska, "".join(radky).count(".") * BUNKA * BUNKA])
	quit()


func _poloha(n: Node3D) -> Transform3D:
	var nad := n.get_parent() as Node3D
	return _poloha(nad) * n.transform if nad else n.transform


## Vrcholy stačí obtisknout samotné, jen trojúhelníky větší než buňka se musí projít i uvnitř.
func _obtiskni(pole: Array, kam: Transform3D, podlaha: bool) -> void:
	var body: PackedVector3Array = kam * (pole[Mesh.ARRAY_VERTEX] as PackedVector3Array)
	for b in body: _bod(b, podlaha)
	var poradi: PackedInt32Array = pole[Mesh.ARRAY_INDEX]
	for i in range(0, poradi.size(), 3):
		var a := body[poradi[i]]
		var u := body[poradi[i + 1]] - a
		var v := body[poradi[i + 2]] - a
		var n := ceili(sqrt(maxf(maxf(u.length_squared(), v.length_squared()), (u - v).length_squared())) / BUNKA) * 2
		if n <= 2: continue
		for j in n + 1:
			for k in n + 1 - j: _bod(a + u * j / n + v * k / n, podlaha)


func _bod(b: Vector3, podlaha: bool) -> void:
	if not podlaha and (b.y < DROBNOSTI_OD or b.y > DO_VYSKY): return
	var x := floori((b.x - pocatek.x) / BUNKA)
	var z := floori((b.z - pocatek.y) / BUNKA)
	if x < 0 or z < 0 or x >= sirka or z >= vyska: return
	var kam := parkety if podlaha else lezi if b.y < OD_VYSKY else prekazi
	kam[z * sirka + x] = 1


func _oblouk_dveri(m: Dictionary) -> void:
	var od := Vector2(m.sikma_stena.od[0], -m.sikma_stena.od[1])
	var podel := (Vector2(m.sikma_stena.do[0], -m.sikma_stena.do[1]) - od).normalized()
	var dovnitr := -podel.orthogonal()
	var kridlo: float = m.dvere.sirka
	var pant := od + podel * (float(m.dvere.od_kraje) + kridlo)
	for i in prekazi.size():
		var k := _stred(i) - pant
		# Zavřené křídlo leží od pantu proti směru stěny, otevřené míří do místnosti.
		if k.length() < kridlo and k.dot(dovnitr) > 0.0 and absf(k.angle_to(-podel)) < deg_to_rad(m.dvere.otevreno): prekazi[i] = 1


func _stred(i: int) -> Vector2:
	return pocatek + (Vector2(i % sirka, i / sirka) + Vector2(0.5, 0.5)) * BUNKA


func _volno() -> PackedStringArray:
	for i in prekazi.size():
		if not parkety[i]: prekazi[i] = 1
	var tesno := _rozsir(prekazi, POLOMER)
	var ulicka := _rozsir(prekazi, POLOMER_V_ULICCE)
	var pozor := _rozsir(lezi, POLOMER_NOHY)
	for i in tesno.size():
		if ULICKA.has_point(_stred(i)): tesno[i] = ulicka[i]
		if _stred(i).y > PREDNI_MEZ: tesno[i] = 1
	var start := Vector2i((STRED_POKOJE - pocatek) / BUNKA)
	var fronta: Array[int] = [start.y * sirka + start.x]
	var dosazeno := PackedByteArray()
	dosazeno.resize(tesno.size())
	while fronta:
		var i: int = fronta.pop_back()
		if tesno[i] or dosazeno[i]: continue
		dosazeno[i] = 1
		fronta.append_array([i - 1, i + 1, i - sirka, i + sirka])
	var radky := PackedStringArray()
	for z in vyska:
		var r := ""
		for i in range(z * sirka, (z + 1) * sirka):
			r += "#" if prekazi[i] else "-" if not dosazeno[i] else "," if pozor[i] else "."
		radky.append(r)
	return radky


## Rozšíří plné buňky o poloměr. Okraj mřížky je vždycky plný, takže se z ní zaplavení nedostane.
func _rozsir(plne: PackedByteArray, polomer: float) -> PackedByteArray:
	var vysledek := PackedByteArray()
	vysledek.resize(plne.size())
	var dosah := floori(polomer / BUNKA)
	for z in vyska:
		for x in sirka:
			if x < 1 or z < 1 or x >= sirka - 1 or z >= vyska - 1: vysledek[z * sirka + x] = 1
			if not plne[z * sirka + x]: continue
			for dz in range(maxi(-dosah, -z), mini(dosah, vyska - 1 - z) + 1):
				for dx in range(maxi(-dosah, -x), mini(dosah, sirka - 1 - x) + 1):
					if Vector2(dx, dz).length() * BUNKA <= polomer: vysledek[(z + dz) * sirka + x + dx] = 1
	return vysledek
