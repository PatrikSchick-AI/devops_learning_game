// Prach: polohy se počítají v shaderu z času, takže nic nesimuluje procesor
// a prach je rozptýlený po místnosti hned v prvním snímku.
shader_type spatial;
render_mode unshaded, blend_add, depth_draw_never, cull_disabled, shadows_disabled, fog_disabled;

uniform vec3 oblast_min = vec3(0.3, 0.3, -4.8);
uniform vec3 oblast_max = vec3(6.0, 2.8, 1.0);
uniform vec3 barva : source_color = vec3(1.0, 0.88, 0.70);
uniform vec3 barva_okna : source_color = vec3(0.62, 0.76, 1.0);
uniform float jas : hint_range(0.0, 1.0) = 0.055;
uniform float zesileni_v_pasu = 4.0;
// Pás světla: obdélník okna promítnutý do místnosti ve směru dopadu.
uniform vec2 okno_x = vec2(2.26, 4.98);
uniform vec2 okno_y = vec2(1.0, 2.86);
uniform float okno_z = -5.0;
uniform vec3 smer_svetla = vec3(0.04, -0.42, 0.91);

varying flat float sila;
varying flat vec3 odstin;

void vertex() {
	vec4 n = INSTANCE_CUSTOM;
	vec3 rozmer = oblast_max - oblast_min;
	// Pomalý proud s vlastní rychlostí každé částice plus drobné kroužení.
	vec3 rychlost = (n.xyz - 0.5) * vec3(0.030, 0.012, 0.030) + vec3(0.004, -0.003, 0.002);
	vec3 p = fract(n.wzx + rychlost * TIME / rozmer) * rozmer;
	p += oblast_min;
	float f = n.w * 6.2831;
	p += vec3(sin(TIME * 0.23 + f), sin(TIME * 0.17 + f * 2.0), cos(TIME * 0.19 + f * 3.0)) * 0.035;

	float k_oknu = (p.z - okno_z) / smer_svetla.z;
	vec3 v_okne = p - smer_svetla * k_oknu;
	float pas = smoothstep(okno_x.x - 0.25, okno_x.x + 0.25, v_okne.x)
		* (1.0 - smoothstep(okno_x.y - 0.25, okno_x.y + 0.25, v_okne.x))
		* smoothstep(okno_y.x - 0.25, okno_y.x + 0.25, v_okne.y)
		* (1.0 - smoothstep(okno_y.y - 0.25, okno_y.y + 0.25, v_okne.y))
		* (1.0 - smoothstep(2.0, 4.5, k_oknu));

	vec3 v_pohledu = (VIEW_MATRIX * vec4(p, 1.0)).xyz;
	float vzdalenost = -v_pohledu.z;
	float prumer = mix(0.0030, 0.0075, n.y * n.y);
	// Menší než zhruba dva pixely by v TAA blikaly: raději větší a slabší.
	float pixel = 2.0 * vzdalenost / (PROJECTION_MATRIX[1][1] * VIEWPORT_SIZE.y);
	pixel = abs(pixel);
	float zvetseny = max(prumer, pixel * 2.2);
	float kryti = prumer / zvetseny;

	// Na krajích oblasti a těsně před kamerou částice mizí, ať nepřeskakují.
	vec3 od_kraje = min(p - oblast_min, oblast_max - p);
	float kraj = smoothstep(0.0, 0.22, min(od_kraje.x, min(od_kraje.y, od_kraje.z)));
	float tresot = 0.65 + 0.35 * sin(TIME * (0.4 + n.z) + f * 5.0);
	sila = jas * kraj * kryti * tresot * smoothstep(0.7, 1.8, vzdalenost) * mix(1.0, zesileni_v_pasu, pas);
	odstin = mix(barva, barva_okna, pas);

	vec3 roh = v_pohledu + vec3(VERTEX.xy * zvetseny, 0.0);
	POSITION = PROJECTION_MATRIX * vec4(roh, 1.0);
}

void fragment() {
	float r = length(UV - 0.5) * 2.0;
	ALBEDO = odstin;
	ALPHA = sila * (1.0 - smoothstep(0.15, 1.0, r));
}
