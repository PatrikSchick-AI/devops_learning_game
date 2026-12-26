shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled;
// Lampy a auta. COLOR.r určuje část: 0 tmavé těleso, 0.5 svítidlo nebo světlomet, 1 zadní světlo.
// U aut je INSTANCE_CUSTOM.x pořadí a .y směr (+1 od nás, -1 k nám); polohu dopočítá vrchol z času,
// stejným vzorcem jako odlesky v zemi, aby k sobě pasovaly.

#include "spolecne.gdshaderinc"

uniform bool auta = false;

varying vec3 bod;
varying vec3 norm;
varying flat vec4 inst;

void vertex() {
	inst = INSTANCE_CUSTOM;
	if (auta) {
		float d = poloha_auta(inst.x, inst.y);
		vec3 p = VERTEX;
		if (inst.y > 0.0) {
			p.xz = -p.xz;
		}
		p.x += ulice.x + ulice.y * d + inst.y * 2.1;
		p.y += zem - 40.0 * (1.0 - jede_auto(inst.x, inst.y));
		p.z -= d;
		VERTEX = p;
	}
	bod = do_mesta((MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz);
	norm = NORMAL;
}

void fragment() {
	vec3 kam = do_mesta(CAMERA_POSITION_WORLD);
	vec3 c = vec3(0.03, 0.032, 0.036) * svetlo_oblohy(normalize(norm)) * 2.0;
	c += barva_obzoru(0.1) * 0.10 * max(norm.y, 0.0);
	vec3 zdroj = vec3(0.0);
	if (COLOR.r > 0.75) {
		zdroj = vec3(1.0, 0.05, 0.02) * mix(0.4, 5.0, umele()) * jas;
	} else if (COLOR.r > 0.25) {
		zdroj = auta ? vec3(1.0, 0.88, 0.70) * mix(1.0, 22.0, umele()) * jas : BARVA_LAMP * mix(0.05, 17.0, umele()) * jas;
	}
	ALBEDO = ovzdusi(c, zdroj, bod, kam, 1.0);
}
