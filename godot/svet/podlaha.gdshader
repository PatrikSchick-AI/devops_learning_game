shader_type spatial;
render_mode cull_back;
// Parkety s rovinným odrazem: druhá kamera zrcadlená pod podlahou kreslí do textury a ta se tu rozostří podle drsnosti dřeva.
#define ZRCADLO
uniform sampler2D zrcadlo : source_color, hint_default_black, filter_linear, repeat_disable;
uniform float sila_odrazu = 1.0;

vec3 odraz_podlahy(vec3 zaklad, float r, float okraj, vec4 bod, vec2 uv, vec2 rozmer, vec3 n, mat4 pohled) {
	vec3 ns = (inverse(pohled) * vec4(n, 0.0)).xyz;
	vec2 posun = ns.xz * vec2(0.035, -0.05);
	float uhel = fract(52.9829189 * fract(dot(bod.xy, vec2(0.06711056, 0.00583715)))) * TAU;
	float polomer = mix(0.0015, 0.022, smoothstep(0.15, 0.8, r));
	vec3 soucet = vec3(0.0);
	for (int i = 0; i < 10; i++) {
		float t = (float(i) + 0.5) / 10.0;
		float a = uhel + float(i) * 2.3999632;
		soucet += min(texture(zrcadlo, vec2(1.0 - uv.x, uv.y) + posun + vec2(cos(a), sin(a) * 1.7) * sqrt(t) * polomer).rgb, vec3(1.6));
	}
	float f = 0.045 + 0.955 * pow(okraj, 5.0) * (1.0 - r * 0.6);
	return soucet / 10.0 * f * mix(1.6, 0.35, r) * sila_odrazu;
}
#define OPOTREBENI
#include "res://svet/povrch.gdshaderinc"
