shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_disabled, diffuse_burley, specular_schlick_ggx;
// Průhledné sklo sklenic a lahví. Bez opotřebení je to obyčejný průhledný materiál, s ním sklo místy zašlo a drží otisky.
#include "res://svet/opotrebeni.gdshaderinc"
uniform vec4 barva : source_color = vec4(1.0);
uniform float drsnost = 0.08;
uniform float odrazivost = 0.7;

void vertex() {
	na_veci = VERTEX;
	kolmo_na_veci = NORMAL;
}

void fragment() {
	ALBEDO = barva.rgb;
	ALPHA = barva.a;
	ROUGHNESS = drsnost;
	SPECULAR = odrazivost;
	if (opotrebeni.x + opotrebeni.y > 0.0) {
		float velke;
		vec4 k = precti_kresbu(velke);
		float zaslo = (0.35 * smoothstep(0.3, 0.8, mix(k.r, velke, 0.4)) + 0.65 * k.b) * spina;
		ALPHA = mix(ALPHA, 0.75, zaslo * 0.30 * opotrebeni.x);
		ALBEDO = mix(ALBEDO, vec3(0.52, 0.50, 0.46), zaslo * 0.35 * opotrebeni.x);
		ROUGHNESS += (zaslo * 0.45 + k.b * otisky * 0.3) * opotrebeni.y;
	}
}
