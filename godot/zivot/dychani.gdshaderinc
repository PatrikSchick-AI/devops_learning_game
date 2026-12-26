// Dýchání a přenášení váhy pro postavy. Vložení:
//   #include "res://zivot/dychani.gdshaderinc"
//   void vertex() { VERTEX = dychej(VERTEX, osa, TIME, faze, pata, hlava); }
// vrchol: prostor modelu (po kostře), osa Y nahoru, metry. osa: svislá osa trupu (x, z).
// pata, hlava: Y chodidel a temene ve stejném prostoru. Všechny díly jedné
// postavy (tělo, mikina, hlava, vlasy) musí dostat stejné hodnoty, jinak se rozejdou.
// faze: libovolné číslo, ať postavy nedýchají zároveň.

vec3 dychej(vec3 vrchol, vec2 osa, float cas, float faze, float pata, float hlava) {
	float h = clamp((vrchol.y - pata) / max(hlava - pata, 0.001), 0.0, 1.0);
	// Nádech je kratší než výdech.
	float f = fract(cas / 4.2 + faze);
	float nadech = f < 0.4 ? smoothstep(0.0, 0.4, f) : 1.0 - smoothstep(0.4, 1.0, f);

	float hrudnik = smoothstep(0.45, 0.66, h) * (1.0 - smoothstep(0.76, 0.90, h));
	float horni = smoothstep(0.45, 0.70, h);
	// Od osy trupu, ne po normále: rub a líc oblečení by se jinak pohnuly proti sobě a podšívka by prorazila ven.
	vec2 od_osy = (vrchol.xz - osa) / 0.14;
	od_osy /= max(length(od_osy), 1.0);
	vec3 ven = vec3(od_osy.x, 0.0, od_osy.y);
	vec3 posun = ven * (0.0033 * nadech * hrudnik);
	posun.y += 0.0018 * nadech * horni;

	// Přenášení váhy: trup se pomalu a nepravidelně naklání, nohy stojí.
	float vaha = smoothstep(0.35, 0.95, h);
	posun.x += (sin(cas * 0.61 + faze * 6.2831) * 0.7 + sin(cas * 0.23 + faze * 11.0) * 0.3) * 0.0022 * vaha;
	posun.z += sin(cas * 0.37 + faze * 4.0) * 0.0009 * vaha;

	float delka = length(posun);
	if (delka > 0.006) posun *= 0.006 / delka;
	return vrchol + posun;
}
