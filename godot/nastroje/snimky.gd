extends SceneTree
## Kolik snímků za sekundu hra zvládne bez čekání na monitor, a nejdelší snímek z deseti sekund:
##   gamescope --backend headless -W 5120 -H 1440 -r 1000 -- godot --disable-vsync --path godot --resolution 5120x1440 -s res://nastroje/snimky.gd
## Čas GPU z vykon.gd závisí na taktu karty, který klesá, když hra čeká na monitor. Tady jede karta naplno.

func _initialize() -> void:
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	var h: Node = (load("res://hlavni.tscn") as PackedScene).instantiate()
	root.add_child(h)
	h.set("_ulozit_za", INF)  # měření nesmí přepsat rozehraný život
	for i in 200: await process_frame
	var casy: Array[float] = []
	var minule := Time.get_ticks_usec()
	var konec := minule + 10_000_000
	while minule < konec:
		await process_frame
		var ted := Time.get_ticks_usec()
		casy.append((ted - minule) / 1000.0)
		minule = ted
	casy.sort()
	var soucet := 0.0
	for c in casy: soucet += c
	print("SNIMKY %d×%d: průměr %.0f za sekundu, 1 %% nejhorších do %.1f ms, nejdelší %.1f ms" % [root.size.x, root.size.y, 1000.0 * casy.size() / soucet, casy[int(casy.size() * 0.99)], casy[-1]])
	quit()
