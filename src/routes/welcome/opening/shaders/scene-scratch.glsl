/* Scratch: the words are turned by hand; every change of direction tears them.
 */
vec3 scene(vec2 p0) {
	vec2 o = vec2(uSize.x * .5, (uNameBox.y + uNameBox.w) * .5), v = p0 - o;
	float r = length(v), a = atan(v.y, v.x), dr = uFilm.z, x = r / dr;
	vec3 c = vinyl(v, dr, .52, -.62, 18.) * mix(1., .72, uHit);
	/* scuffs turn with the record, the lamps stay in the room */
	float sc_ = pow(
		noise(vec2(cos(a - uFilm.w), sin(a - uFilm.w)) * 4. + floor(r / 9.) * .7),
		5.
	);
	c += vec3(.10, .05, .10) * sc_ * step(x, .985) * step(.33, x) *
		exp(-abs(uFilm.y) * 30.);
	/* strobe dots on the rim of the platter */
	if (x > 1.012 && x < 1.13) {
		float nd = 150., row = floor((x - 1.012) / .0295),
					f = fract((x - 1.012) / .0295) - .5;
		float u = (a - uFilm.w + row * .013) * nd / 6.28318;
		float w = .30 / (1. + abs(uFilm.y) * 22.);
		vec2 q = vec2(fract(u) - .5, f * 1.15);
		float dt = smoothstep(.34, .20, length(q));
		dt = mix(
			dt, .30 * smoothstep(.45, .2, abs(f)), clamp(abs(uFilm.y) * 14., 0., 1.)
		);
		vec3 lp = mix(LAMP_MAGENTA, LAMP_LIME, smoothstep(-.5, .5, cos(a))) *
			(.25 + .75 * pow(abs(cos(a)), 2.));
		c += lp * dt * .55;
	}
	c += vec3(.012, .004, .014) * smoothstep(1.13, 1.2, x);
	vec3 ink = vec3(0), al = vec3(0);
	float jit = hash2(p0 + fract(uTime) * 31.), ca = .0008 + uBleed * .020;
	vec2 jj = tear(p0, uBleed);
	bool mv = abs(uFilm.y) > .002;
	int n = mv ? 9 : 1;
	for (int i = 0; i < n; i++) {
		float f = mv ? (float(i) + jit) / 9. - .5 : 0., b = uFilm.x + f * uFilm.y;
		vec2 q1 = o + rot(-b - ca) * (v + jj);
		if (abs(q1.y - o.y) > uSize.y * .5) {
			continue;
		}
		vec2 q2 = o + rot(-b + ca) * (v + jj);
		vec4 k1 = wordDistances(q1), k2 = wordDistances(q2);
		float m = cover(nearest(k1)), g = cover(nearest(k2));
		vec3 e = vec3(m, g, m);
		al += e;
		ink += e * mix(wordColor(k1) * 1.45, vec3(1.35), uHit);
	}
	al /= float(n);
	ink /= float(n);
	ink *= mix(1., .42, clamp(abs(uFilm.y) * 2.2, 0., 1.));
	c =
		mix(
			c *
				(1. -
				 .55 * smoothstep(uCap * .2, 0., nameDistance(o + rot(-uFilm.x) * v))),
			vec3(0), al
		) +
		ink * (1. + 1.2 * (1. - max(al.r, al.g)) * step(.002, abs(uFilm.y)));
	return c;
}
