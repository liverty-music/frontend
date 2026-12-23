/* Beam: one groove carries two words; the magenta lamp reads LIVE, the lime
 * lamp reads LIBERTY. */
vec3 scene(vec2 p0) {
	vec2 p = p0 + tear(p0, uBleed),
			 o = vec2(uSize.x * .5, (uNameBox.y + uNameBox.w) * .5) +
		uPointer * vec2(12., 8.),
			 v = p - o;
	float r = length(v), a = atan(v.y, v.x),
				dr = max(uSize.x * .47, uSize.y * .42);
	vec3 c = max(
		vinyl(v, dr, uFilm.x, uFilm.y, mix(20., 12., uHit)) * mix(2.1, 1.15, uHit) -
			vec3(.012, .006, .016),
		0.
	);
	vec4 k = wordDistances(p);
	float d = nearest(k);
	c *= 1. - .6 * smoothstep(uCap * .14, 0., d) * uHit;
	float ca = .8 + uBleed * uCap * .07;
	vec2 cd = fringe(p, ca);
	vec4 u = wordDistances(p + cd), w = wordDistances(p - cd);
	float b1 = pow(abs(cos(a - uFilm.x)), 4.),
				b2 = pow(abs(cos(a - uFilm.y)), 4.);
	b1 = max(b1, exp(-r / (uCap * .8)) * pow(abs(cos(uFilm.x)), 6.));
	b2 = max(b2, exp(-r / (uCap * .8)) * pow(abs(cos(uFilm.y)), 6.));
	float g1 = cos(uFilm.x), g2 = cos(uFilm.y);
	b1 *= mix(.06, 1., smoothstep(.15, .8, abs(g1)));
	b2 *= mix(.06, 1., smoothstep(.15, .8, abs(g2)));
	float gr = .78 + .22 * sin(r * 1.55);
	vec3 two = LAMP_MAGENTA * cover(u.x) * (b1 * 1.75 + .012) * gr +
		LAMP_LIME * cover(w.y) * (b2 * 1.6 + .012) * gr;
	vec3 c1 = c * (1. - .8 * max(cover(k.x) * b1, cover(k.y) * b2)) + two;
	float mu = smoothstep(uFilm.z - .10, uFilm.z + .02, a);
	u.z = mix(uFar, u.z, mu);
	w.z = mix(uFar, w.z, mu);
	float m = cover(nearest(u)), g = cover(nearest(w));
	vec3 c2 = mix(
		c, vec3(1.25) + (LAMP_MAGENTA * b1 + LAMP_LIME * b2) * .35, vec3(m, g, m)
	);
	c2 += vec3(1.6) * cover(k.z) * exp(-pow((a - uFilm.z) / .10, 2.)) *
		step(-.15, uFilm.z);
	c = mix(c1, c2, uHit);
	c += softColor(p) * glow(d, uCap * .22) * .05 * uHit *
		mix(1., mu, step(uMidY, p.y));
	return c;
}
