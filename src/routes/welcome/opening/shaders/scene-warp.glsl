/* Warp: the words fly out of a tunnel of light, the V arrives from behind the
 * viewer. */
vec3 rays(vec2 v) {
	float r = length(v) / uSize.y, a = atan(v.y, v.x) / 6.2832 + .5;
	vec3 c = vec3(0);
	for (int k = 0; k < 3; k++) {
		float fk = float(k), n = 90. + fk * 70., id = floor(a * n),
					h = hash1(id + fk * 91.), x = fract(a * n) - .5;
		float z = fract(h * 13. + uFilm.x * (.6 + h) - log(r + .03) * .42);
		float len = .10 + .55 * uFilm.y;
		float b = smoothstep(len, 0., z) * smoothstep(0., .02, z) *
			exp(-x * x * 22.) * step(.45, hash1(id * 3.1 + fk));
		c += (h < .46     ? uMagenta
						: h < .88 ? uLime
											: vec3(.9)) *
			b * smoothstep(.02, .45, r) * (.8 + fk * .3);
	}
	return c;
}
vec3 scene(vec2 p0) {
	vec2 o = vec2(uSize.x * .5, (uNameBox.y + uNameBox.w) * .5) +
		uPointer * vec2(18., 10.);
	vec2 j = tear(p0, uBleed), p = p0 + j, v = p - o;
	vec3 c = rays(v) * mix(.75, .5, uHit) * (.45 + uFilm.y * .8);
	c *= 1. - .88 * smoothstep(uCap * .30, uCap * .02, nameDistance(p));
	vec3 tr = vec3(0);
	float jit = hash2(p0 + fract(uTime) * 31.);
	for (int i = 0; i < 20; i++) {
		float f = (float(i) + jit) / 20.;
		vec2 q = o + v * (1. - f * (.30 + .45 * uFilm.z));
		float d = nameDistance(q);
		tr += softColor(q) * smoothstep(1.5, -1.5, d) * (1. - f) * (1. - f);
	}
	c += tr * mix(.05, .13, uHit) * (1. + uFilm.z * .5);
	float ca = 1. + uBleed * uCap * .07,
				m = smoothstep(.8, -.8, nameDistance(p + fringe(p, ca))),
				g = smoothstep(.8, -.8, nameDistance(p - fringe(p, ca)));
	vec3 face = mix(nameColor(p) * 1.35, vec3(1.35), uHit);
	return mix(c, face, vec3(m, g, m));
}
