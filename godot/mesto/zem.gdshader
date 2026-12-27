shader_type spatial;
render_mode unshaded, fog_disabled, shadows_disabled;
// Zem: hlavní ulice s mokrou dlažbou, odlesky lamp a aut, jinde tma dvorů s náznakem světla.

#include "spolecne.gdshaderinc"

varying vec3 bod;

void vertex() {
	bod = do_mesta((MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz);
}

// Protáhlý odlesk bodového světla: paprsek odražený od mokré země mine světlo o (dx, dy).
float odlesk(float dx, float dy, float sirka, float delka) {
	return exp(-dx * dx / (sirka * sirka) - dy * dy / (delka * delka));
}

void fragment() {
	vec3 kam = do_mesta(CAMERA_POSITION_WORLD);
	vec3 v = normalize(bod - kam);
	float d = -bod.z;
	float t = bod.x - ulice.x - ulice.y * d;
	float pix = max(fwidth(t), 1e-3);
	float hrb = texture(sum, bod.xz * vec2(0.09, 0.05)).r;
	float louze = smoothstep(0.42, 0.62, texture(sum, bod.xz * 0.033 + 0.6).r) * dest;
	float v_ulici = clamp((ulice.z + 0.5 - abs(t)) / pix + 0.5, 0.0, 1.0);
	float vozovka = clamp((ulice.z - 2.0 - abs(t)) / pix + 0.5, 0.0, 1.0);

	vec3 zaklad = mix(vec3(0.05, 0.048, 0.045), vec3(0.11, 0.10, 0.095), v_ulici * (1.0 - vozovka));
	zaklad *= mix(0.6, 1.3, hrb);
	vec3 svetlo = barva_zenitu() * mix(0.35, 0.7, v_ulici);
	float od_lampy = (fract(d / ROZESTUP_LAMP) - 0.5) * ROZESTUP_LAMP;
	float kaluz = 1.0 / pow(1.0 + (od_lampy * od_lampy + pow(abs(t) - ulice.z + 1.4, 2.0)) / (VYSKA_LAMP * VYSKA_LAMP), 1.5);
	svetlo += BARVA_LAMP * umele() * 2.0 * kaluz * v_ulici * jas;
	float ctvrt = texture(sum, bod.xz * 0.0031 + 0.37).r;
	svetlo += BARVA_LAMP * umele() * 0.9 * smoothstep(0.4, 0.7, ctvrt) * (1.0 - v_ulici) * jas;
	vec3 c = zaklad * svetlo;

	if (v_ulici > 0.0) {
		vec3 n = normalize(vec3((hrb - 0.5) * 0.05, 1.0, (texture(sum, bod.xz * vec2(0.05, 0.11) + 0.3).r - 0.5) * 0.05));
		vec3 r = reflect(v, n);
		float rs = r.y / max(-r.z, 0.02);
		float rx = r.x / max(-r.z, 0.02) - ulice.y;
		float fres = 0.05 + 0.75 * pow(1.0 - clamp(-v.y, 0.0, 1.0), 6.0);
		float mokro = mix(0.18, 0.95, dest) * mix(0.55, 1.0, louze);
		// Nebe vidí dlažba jen v pruhu mezi domy.
		float pruh_nebe = smoothstep(ulice.z + 3.0, 0.0, abs(t + rx * 90.0));
		vec3 z = mix(barva_zenitu() * 0.16, barva_obzoru(r.x / max(-r.z, 0.05)), pruh_nebe * 0.75);
		float prvni = round((d + VYSKA_LAMP / rs) / ROZESTUP_LAMP - 0.5);
		for (int i = -1; i <= 1; i++) {
			float dl = (prvni + float(i) + 0.5) * ROZESTUP_LAMP - d;
			if (dl < 0.0) {
				continue;
			}
			float dy = dl * rs - VYSKA_LAMP;
			for (float s = -1.0; s < 2.0; s += 2.0) {
				float dx = t + rx * dl - s * (ulice.z - 1.4);
				z += BARVA_LAMP * vec3(1.0, 0.90, 0.75) * umele() * 2.8 * odlesk(dx, dy, 0.75, 3.4) * jas;
			}
		}
		// Světla aut se v mokré vozovce táhnou k nám.
		for (float s = -1.0; s < 2.0; s += 2.0) {
			float cil = d + 0.7 / rs;
			for (float i = 0.0; i < 12.0; i += 1.0) {
				float da = poloha_auta(i, s) - s * 2.0 - d;
				if (abs(da - (cil - d)) > 40.0 || da < -1.0) {
					continue;
				}
				float dx = abs(t + rx * da - s * 2.1) - 0.65;
				float dy = da * rs - 0.7;
				vec3 b = s < 0.0 ? vec3(1.0, 0.84, 0.58) * 9.0 : vec3(1.0, 0.06, 0.03) * 5.0;
				z += b * jede_auto(i, s) * odlesk(dx, dy, 0.42, 1.3) * mix(0.25, 1.0, umele()) * jas;
			}
		}
		c += z * fres * mokro * v_ulici;
	}
	ALBEDO = ovzdusi(c, vec3(0.0), bod, kam, 1.0);
}
