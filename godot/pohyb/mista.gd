class_name Mista
extends RefCounted
## Místa v bytě, kde se dá něco dělat: kam se postavit, kam koukat, kam si sednout nebo lehnout a kam se dá kliknout.
## Rozměry jsou odečtené z modelu a ze smer/scena.json (tam Blender x, y, z = tady x, z, -y).

## stoj: kde postava stojí. hledi: bod, ke kterému se otočí. obaly: kvádry pro kliknutí a zvýraznění, u dveří natočené podle šikmé stěny.
## skrz: k místu patří i to, co je za ním vidět. obrys: zvýrazní se jen tolik prvních kvádrů (pod stolem by se obtahovaly kabely).
## K židli i ke gauči se sedá ze vzdálenosti 0,60 m, tolik couvne pohyb sedni.
## kotva: bod a uhel postavy v sedě nebo vleže (kouká na +Z) a pohyby. Točná židle se pro sednutí otočí k postavě a pak s ní zpátky ke stolu.
const SEZNAM: Dictionary[StringName, Dictionary] = {
	&"pocitac": {
		"popisek": "Sednout k počítači", "stoj": Vector3(3.854, 0, -3.271), "hledi": Vector3(4.368, 0, -2.962),
		"obaly": [AABB(Vector3(3.60, 0.77, -4.56), Vector3(0.76, 0.56, 0.26)), AABB(Vector3(3.0, 0.03, -3.90), Vector3(0.69, 1.03, 0.69)), AABB(Vector3(2.64, 0.03, -4.60), Vector3(2.18, 0.75, 0.76))], "obrys": 2,
		"kotva": {"bod": Vector3(3.34, 0, -3.58), "uhel": deg_to_rad(180.0 - 31.0), "tam": &"sedni", "smycka": &"sedi", "zpet": &"vstan", "tocna": true},
	},
	&"postel": {
		# Lehá se z jižní strany, na severní je u polštáře naskládaná peřina.
		"popisek": "Jít spát", "stoj": Vector3(1.15, 0, -1.02), "hledi": Vector3(1.15, 0, 0),
		"obaly": [AABB(Vector3(0.03, 0.03, -2.87), Vector3(2.21, 0.69, 1.8)), AABB(Vector3(0.15, 0.6, -2.82), Vector3(0.72, 0.35, 1.0)), AABB(Vector3(0.03, 0.6, -2.78), Vector3(0.15, 0.42, 1.56))],
		"kotva": {"bod": Vector3(1.09, 0, -2.0), "uhel": deg_to_rad(90.0), "tam": &"lehni", "smycka": &"lezi", "zpet": &"vstan_z_postele"},
	},
	&"gauc": {
		"popisek": "Sednout na gauč", "stoj": Vector3(3.37, 0, -1.15), "hledi": Vector3(3.37, 0, -2.0),
		# Opěradlo a sedák zvlášť: jeden vysoký kvádr by sebral i kliky na podlahu za gaučem.
		"obaly": [AABB(Vector3(1.98, 0.03, -0.36), Vector3(2.04, 0.96, 0.42)), AABB(Vector3(1.98, 0.03, -0.92), Vector3(2.04, 0.6, 0.56))],
		# Měkký sedák je o něco výš než židle.
		"kotva": {"bod": Vector3(3.37, 0.05, -0.55), "uhel": PI, "tam": &"sedni", "smycka": &"sedi", "zpet": &"vstan"},
	},
	&"lednice": {
		"popisek": "Otevřít lednici", "stoj": Vector3(0.95, 0, -3.98), "hledi": Vector3(0.75, 0, -4.65),
		"obaly": [AABB(Vector3(0.43, 0.03, -4.97), Vector3(0.6, 1.46, 0.64))],
	},
	&"sporak": {
		"popisek": "Uvařit si", "stoj": Vector3(1.95, 0, -3.97), "hledi": Vector3(1.95, 0, -4.7),
		"obaly": [AABB(Vector3(1.69, 0.03, -4.98), Vector3(0.53, 1.02, 0.67))],
	},
	&"okno": {
		"popisek": "Podívat se z okna", "stoj": Vector3(2.22, 0, -4.05), "hledi": Vector3(3.0, 0, -5.2),
		"obaly": [AABB(Vector3(2.23, 0.97, -5.13), Vector3(2.78, 1.93, 0.08))], "skrz": true,
	},
	&"lampicka": {
		"popisek": "Přepnout lampičku", "stoj": Vector3(0.92, 0, -3.18), "hledi": Vector3(0.32, 0, -3.2),
		"obaly": [AABB(Vector3(0.12, 0.54, -3.40), Vector3(0.44, 0.44, 0.46))],
	},
	&"dvere": {
		"popisek": "Otevřít dveře", "stoj": Vector3(4.98, 0, -2.82), "hledi": Vector3(5.84, 0, -2.74),
		"obaly": [AABB(Vector3(5.32, 0.03, -2.89), Vector3(1.04, 2.1, 0.3))], "natoceni": deg_to_rad(-52.6), "skrz": true,
	},
	# Karel chodí, takže bod i obal se počítají od jeho uzlu.
	&"karel": {"popisek": "Promluvit s Karlem", "obaly": [AABB(Vector3(-0.38, 0.03, -0.38), Vector3(0.76, 1.85, 0.76))]},
}
const ODSTUP_OD_KARLA := 1.0


## Vrátí {stoj, uhel}: kam se u místa postavit a kam se natočit.
static func postaveni(id: StringName, karel: Node3D, navigace: Navigace) -> Dictionary:
	var stoj: Vector3
	var hledi: Vector3
	if id == &"karel":
		hledi = karel.global_position
		stoj = _pred_karlem(karel, navigace)
	else:
		stoj = SEZNAM[id].stoj
		hledi = SEZNAM[id].hledi
	return {"stoj": stoj, "uhel": atan2(hledi.x - stoj.x, hledi.z - stoj.z)}


## Kvádry místa jako převod z jednotkové krychle kolem počátku do světa. Čte je kliknutí i zvýraznění.
static func obaly(id: StringName, karel: Node3D) -> Array[Transform3D]:
	var vysledek: Array[Transform3D] = []
	if id == &"karel" and (not is_instance_valid(karel) or not karel.is_visible_in_tree()): return vysledek
	for o: AABB in SEZNAM[id].obaly:
		var t := Transform3D(Basis(Vector3.UP, SEZNAM[id].get("natoceni", 0.0)) * Basis.from_scale(o.size), o.get_center())
		vysledek.append(karel.global_transform * t if id == &"karel" else t)
	return vysledek


## Které místo je pod paprskem nejblíž. Prázdné, když žádné.
static func pod_paprskem(od: Vector3, smer: Vector3, karel: Node3D) -> StringName:
	var nej := INF
	var kdo := &""
	for id in SEZNAM:
		for o in obaly(id, karel):
			var zpet := o.affine_inverse()
			var bod: Variant = AABB(-Vector3.ONE * 0.5, Vector3.ONE).intersects_ray(zpet * od, zpet.basis * smer)
			if bod == null: continue
			var daleko := od.distance_to(o * (bod as Vector3))
			if daleko < nej:
				nej = daleko
				kdo = id
	return kdo


## Metr před Karlem, a když tam stojí nábytek, co nejblíž jeho pohledu do strany.
static func _pred_karlem(karel: Node3D, navigace: Navigace) -> Vector3:
	var kde := Vector3(karel.global_position.x, 0, karel.global_position.z)
	for stupne: float in [0, 20, -20, 40, -40, 60, -60, 90, -90, 120, -120, 150, -150, 180]:
		var bod := kde + (karel.global_basis.z.normalized() * ODSTUP_OD_KARLA).rotated(Vector3.UP, deg_to_rad(stupne))
		if navigace.volno(bod): return bod
	return navigace.nejblizsi(kde)
