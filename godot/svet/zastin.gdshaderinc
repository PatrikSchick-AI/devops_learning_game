// Měkký stín pod postavami: každá je popsaná několika koulemi a plocha ztmavne podle toho, co jí koule zakryjí.
// Koule plní zastin.gd, w = 0 znamená prázdné místo.
global uniform mat4 zastin_0;
global uniform mat4 zastin_1;
global uniform mat4 zastin_2;
global uniform mat4 zastin_3;

// Kolik zbyde ze světla ze směru `k` za koulí. `d` je střed koule od plochy, `sirka` rozptyl stínu na metr vzdálenosti.
float za_kouli(vec3 d, float w, vec3 k, float sirka) {
	float pred = dot(d, k);
	float okraj = 0.35 * w + max(pred, 0.0) * sirka;
	float kryje = smoothstep(okraj, -okraj, length(d - pred * k) - w) * min(1.0, w * w / (okraj * okraj));
	// Koule, ve které nebo těsně u které plocha leží, je její vlastní tělo.
	return 1.0 - kryje * smoothstep(0.5, 1.5, pred / w);
}

// Vrací, kolik zbyde: x z rozptýleného světla, y z paprsků z okna (směr k_oknu), z ze světla od lampy na chodbě (směr k_lampe).
// zblizka: od kolika poloměrů koule začíná stínit. Postava má koule uvnitř sebe, její vlastní povrch těsně kolem nich tmavnout nesmí.
vec3 zastin(vec3 p, vec3 n, float zblizka, vec3 k_oknu, vec3 k_lampe) {
	mat4 skupiny[4] = {zastin_0, zastin_1, zastin_2, zastin_3};
	vec3 s = vec3(1.0);
	for (int i = 0; i < 16; i++) {
		vec4 k = skupiny[i / 4][i % 4];
		vec3 d = k.xyz - p;
		if (k.w <= 0.0 || dot(d, d) > 9.0) continue;
		s.y *= za_kouli(d, k.w, k_oknu, 0.03);
		s.z *= za_kouli(d, k.w, k_lampe, 0.08);
		float h2 = dot(d, d) / (k.w * k.w);
		if (h2 > 64.0) continue;
		float kolmo = dot(n, d) / k.w; // výška středu koule nad plochou v poloměrech
		float zakryto = kolmo > 1.0 ? kolmo / (h2 * sqrt(h2)) : pow(clamp(0.5 * (kolmo + 1.0) / h2, 0.0, 1.0), 1.5);
		zakryto *= 1.0 - h2 / 64.0;
		if (zblizka > 0.0) zakryto *= smoothstep(zblizka, zblizka * 2.0, h2);
		s.x *= 1.0 - min(zakryto, 0.92);
	}
	// Koule zaberou jen část těla, proto na druhou: tak postava na podlaze opravdu stojí.
	return vec3(s.x * s.x, s.yz);
}
