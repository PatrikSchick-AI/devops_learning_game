// Krátká značka na podlaze tam, kam hráč klikl: kroužek se stáhne k bodu a zmizí.
shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled;

uniform vec3 barva : source_color = vec3(0.5, 0.94, 0.75);
uniform float cas = 1.0; // 0 klik, 1 konec

void fragment() {
	float r = length(UV - 0.5) * 2.0;
	float kruh = mix(0.92, 0.42, 1.0 - pow(1.0 - cas, 3.0));
	float sirka = fwidth(r) * 1.5;
	float prstenec = smoothstep(0.075 + sirka, 0.075, abs(r - kruh));
	float tecka = smoothstep(0.13 + sirka, 0.13, r);
	ALBEDO = barva;
	ALPHA = max(prstenec, tecka) * (1.0 - smoothstep(0.55, 1.0, cas)) * 0.9;
}
