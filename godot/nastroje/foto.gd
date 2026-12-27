extends "res://nastroje/vstupy.gd"
## Vyfotí scénu: XDG_DATA_HOME=$(mktemp -d) godot --path <projekt> -s res://nastroje/foto.gd -- <scéna> <obrázek> [snímků před fotkou] [metoda kořene k zavolání]
## Na konec vypíše průměrnou dobu snímku na procesoru a grafice.

func zkouska() -> void:
	var a := OS.get_cmdline_user_args()
	var scene: Node = (load(a[0]) as PackedScene).instantiate()
	root.add_child(scene)
	var frames := int(a[2]) if a.size() > 2 else 90
	if a.size() > 3 and scene.has_method(a[3]): scene.call_deferred(a[3])
	RenderingServer.viewport_set_measure_render_time(root.get_viewport_rid(), true)
	var gpu := 0.0; var cpu := 0.0; var n := 0
	for i in frames:
		await process_frame
		if i > frames / 2:
			gpu += RenderingServer.viewport_get_measured_render_time_gpu(root.get_viewport_rid())
			cpu += RenderingServer.viewport_get_measured_render_time_cpu(root.get_viewport_rid()); n += 1
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(a[1])
	print("FOTO %s %s | GPU %.2f ms, CPU %.2f ms na snímek" % [a[1], root.size, gpu / max(n, 1), cpu / max(n, 1)])
	quit()
