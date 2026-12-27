// Náhodné číslo 0 až 1 pro celočíselnou souřadnici, na každé kartě stejné.
float nahoda(vec2 p) {
	uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
	uint n = (q.x ^ q.y) * 1597334673u;
	n ^= n >> 15u;
	n *= 2246822519u;
	n ^= n >> 13u;
	return float(n) * (1.0 / 4294967295.0);
}
