extends SceneTree
## Změří, kolik stojí jednotlivé efekty: godot --path <projekt> -s res://nastroje/vykon.gd

func _initialize() -> void:
	var h: Node = (load("res://hlavni.tscn") as PackedScene).instantiate()
	root.add_child(h)
	h.set("_ulozit_za", INF)  # měření nesmí přepsat rozehraný život
	h.call_deferred("na_fotku")
	var e: Environment = h.get_node("Prostredi").environment
	var vp := root.get_viewport_rid()
	RenderingServer.viewport_set_measure_render_time(vp, true)
	var zr: SubViewport = h.get_node("Zrcadlo")
	RenderingServer.viewport_set_measure_render_time(zr.get_viewport_rid(), true)
	for i in 90: await process_frame
	await _mer("vše", zr)
	e.ssr_enabled = false
	await _mer("bez SSR", zr)
	e.volumetric_fog_enabled = false
	await _mer("i bez mlhy", zr)
	e.glow_enabled = false
	await _mer("i bez záře", zr)
	(h.get_node("Kamera") as Camera3D).attributes = null
	await _mer("i bez hloubky ostrosti", zr)
	zr.render_target_update_mode = SubViewport.UPDATE_DISABLED
	await _mer("i bez zrcadla", zr)
	for n in h.get_children():
		if n.name.to_lower().begins_with("mesto"): (n as Node3D).visible = false
	await _mer("i bez města", zr)
	for n in h.get_children():
		if n is CanvasLayer: (n as CanvasLayer).visible = false
	await _mer("i bez HUD a ladění", zr)
	for l: Light3D in h.find_children("*", "Light3D", true, false): l.visible = false
	await _mer("i bez světel", zr)
	root.use_taa = false
	root.msaa_3d = Viewport.MSAA_DISABLED
	await _mer("i bez vyhlazení", zr)
	quit()


func _mer(co: String, zr: SubViewport) -> void:
	for i in 20: await process_frame
	var g := 0.0; var z := 0.0
	for i in 60:
		await process_frame
		g += RenderingServer.viewport_get_measured_render_time_gpu(root.get_viewport_rid())
		z += RenderingServer.viewport_get_measured_render_time_gpu(zr.get_viewport_rid())
	print("VYKON %-26s hlavní %.2f ms, zrcadlo %.2f ms" % [co, g / 60.0, z / 60.0])
