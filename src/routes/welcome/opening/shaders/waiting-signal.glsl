/* A ring of light in the middle that the signal keeps tearing. */
vec3 scene(vec2 p0) {
	vec2 o = middle(), p = p0 + tear(p0, uBleed) * .8;
	float S = min(uSize.x, uSize.y), f = floor(uTime * 24.);
	float ln = hash2(vec2(floor(p0.y / 2.), f));
	float R = S * .20 * (1. + .025 * sin(uTime * 2.1)) * (1. - .16 * uPress) + easeOut(tapped() / .5) * S * 1.1 * isTapped();
	float off = 2.6 + uBleed * S * (.02 + .07 * ln) * sin(uTime * 7.);
	vec2 lean = (uFinger.xy - o) * .10 * uFinger.z;
	float th = 2.2 + 2.5 * uPress + 12. * tapped();
	vec3 c = vec3(0);
	float m = length(p + vec2(off, 0) - o - lean) - R, l = length(p - vec2(off, 0) - o - lean * .6) - R;
	float im = smoothstep(.8, -.8, abs(m) - th), il = smoothstep(.8, -.8, abs(l) - th);
	float sc = .88 + .12 * sin(p0.y * 2.094);
	c += A * (im * 1.25 * sc + exp(-abs(m) / 16.) * .16) + B * (il * 1.15 * sc + exp(-abs(l) / 16.) * .16);
	c += vec3(.5) * im * il;
	/* the tails an overloaded line leaves */
	for (int i = 1; i <= 6; i++) {
		float g = float(i) / 6., tail = S * (.02 + .26 * uBleed * (.3 + ln)) * g;
		c += A * smoothstep(.8, -.8, abs(length(p + vec2(off + tail, 0) - o) - R) - th) * (1. - g) * .5 * uBleed;
		c += B * smoothstep(.8, -.8, abs(length(p - vec2(off + tail, 0) - o) - R) - th) * (1. - g) * .5 * uBleed;
	}
	c += (A * smoothstep(0., -R, m) + B * smoothstep(0., -R, l)) * (.05 + .16 * uPress + .10 * uBleed);
	c += vec3(.006, .002, .007) * (.6 + .8 * ln * uBleed);
	return c * leave(.06, .36);
}
