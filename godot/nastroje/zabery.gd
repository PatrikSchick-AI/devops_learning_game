extends "res://nastroje/vstupy.gd"
## Fotí byt ze stálých kamer večer i ve dne, aby šlo srovnat vzhled dvou verzí hry. Rozhraní je schované a hodiny stojí.
##   XDG_DATA_HOME=$(mktemp -d) gamescope --backend headless -W 2560 -H 1440 -- godot --audio-driver Dummy --fixed-fps 60 \
##     --path godot --resolution 2560x1440 -s res://nastroje/zabery.gd -- <složka> [opotřebení,lesk] [pohyb|jméno záběru …]
## Se stálým krokem (--fixed-fps) vyjdou dva běhy stejné hry stejně. "pohyb" místo snímků nafotí plynulý pohyb kamery, na něm je vidět blikání.

## odkud, kam, ohnisko (zorný úhel). Prázdný záběr je výchozí pohled hry.
const ZABERY: Dictionary[String, Array] = {
	"byt": [],
	"stul": [Vector3(3.55, 1.85, -2.35), Vector3(3.80, 0.82, -4.35), 38.0],
	"kuchyn": [Vector3(1.95, 1.75, -2.75), Vector3(1.45, 1.00, -4.75), 42.0],
	"lednice": [Vector3(1.35, 1.55, -3.05), Vector3(0.70, 0.95, -4.60), 40.0],
	"dvere": [Vector3(3.95, 1.55, -1.35), Vector3(5.45, 0.95, -2.45), 42.0],
	"podlaha": [Vector3(3.90, 1.70, -1.75), Vector3(3.45, 0.10, -3.35), 42.0],
	"stolek": [Vector3(2.90, 1.55, -0.45), Vector3(2.86, 0.42, -1.80), 40.0],
}
const HODINY: Dictionary[String, float] = {"vecer": 19.0 * 60.0 + 42.0, "den": 13.0 * 60.0}
const SNIMKU_POHYBU := 48


func zkouska() -> void:
	var a := OS.get_cmdline_user_args()
	if a: DirAccess.make_dir_recursive_absolute(a[0])
	if a.size() > 1 and "," in a[1] and ProjectSettings.has_setting("shader_globals/opotrebeni"):
		var v := a[1].split_floats(",")
		RenderingServer.global_shader_parameter_set("opotrebeni", Vector2(v[0], v[1]))
	seed(1)
	await spust()
	hud.visible = false
	rezie.rychlost = 0
	# Hráč si lehne, aby na stole ani v kuchyni nic nezakrýval. Karel stojí ve dveřích, mimo celkový záběr proto zmizí.
	ovladani.umisti(&"postel")
	var kamera: Kamera = h.kamera
	kamera.dychani = 0.0
	kamera.ovladani = false
	var jen := Array(a).filter(func(x: String) -> bool: return ZABERY.has(x))
	for doba in HODINY:
		hra.cas = HODINY[doba]
		if "pohyb" in a:
			for zaber: String in (jen if jen else ["byt", "kuchyn"]): await _pohyb(kamera, zaber, doba)
			continue
		for zaber in ZABERY:
			if jen and zaber not in jen: continue
			_postav(kamera, zaber)
			await cekej(60)
			await snimek("%s-%s" % [zaber, doba])
	konec()


func _postav(kamera: Kamera, zaber: String, posun := 0.0) -> void:
	kamera.set_process(false)
	karel.position.y = -10.0 if ZABERY[zaber] else 0.0
	kamera.attributes.set("dof_blur_amount", 0.0 if ZABERY[zaber] else Kamera.ROZOSTRENI)
	var z: Array = ZABERY[zaber] if ZABERY[zaber] else [Kamera.VYCHOZI_POLOHA, Kamera.VYCHOZI_CIL, Kamera.ZORNY_UHEL]
	kamera.fov = z[2]
	var rameno: Vector3 = z[0] - z[1]
	kamera.look_at_from_position(z[1] + rameno.rotated(Vector3.UP, posun), z[1])


## Kamera pomalu obíhá cíl, každý snímek je jeden skutečný snímek hry.
func _pohyb(kamera: Kamera, zaber: String, doba: String) -> void:
	for i in 40 + SNIMKU_POHYBU:
		_postav(kamera, zaber, deg_to_rad(0.12 * (i - 40 - SNIMKU_POHYBU / 2.0)))
		await process_frame
		if i >= 40: await snimek("%s-%s-%02d" % [zaber, doba, i - 40])
