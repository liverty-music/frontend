/* Signal: two projectors, one magenta, one lime; where they agree the light is
 * white. */
vec2 two(vec2 p) {
	vec4 k = wordDistances(p);
	float o = min(k.z, k.w);
	vec2 d =
		uFuse > .5 ? vec2(min(min(k.x, k.y), o)) : vec2(min(k.x, o), min(k.y, o));
	return smoothstep(vec2(.8), vec2(-.8), d);
}
vec3 scene(vec2 p0) {
	float ln = hash2(vec2(floor(p0.y / 2.), floor(uTime * 24.)));
	vec2 p = p0 + tear(p0, uBleed) * mix(.55, .8, uHit);
	float side = sin(uTime * 7.);
	float off = max(uCap * .012, 1.) + uBleed * uCap * (.05 + .15 * ln) * side +
		(uTime > uHitTime ? exp(-(uTime - uHitTime) * 6.) * uCap * .35 : 0.);
	float m = two(p + vec2(off, 0)).x, l = two(p - vec2(off, 0)).y, tm = 0.,
				tl = 0.;
	float tail = uCap * (.05 + .55 * uBleed * (.3 + ln));
	for (int i = 1; i <= 7; i++) {
		float f = float(i) / 7.;
		tm += two(p + vec2(off + f * tail, 0)).x * (1. - f);
		tl += two(p - vec2(off + f * tail, 0)).y * (1. - f);
	}
	tm *= .16 * (.25 + uBleed);
	tl *= .16 * (.25 + uBleed);
	float sc_ = .90 + .10 * sin(p0.y * 2.094);
	/* the light of the two projectors: the brand colours, brightened */
	vec3 beamA = uMagenta * vec3(1.0636, 5., 1.7368),
			 beamB = uLime * vec3(1.1806, 1.2821, 2.2222);
	vec3 c = beamA * (m * 1.15 * sc_ + tm) + beamB * (l * 1.15 * sc_ + tl);
	vec4 k = wordDistances(p);
	float d = nearest(k);
	c += (uFuse > .5 ? mix(
											 beamA, beamB,
											 smoothstep(uMidY - uCap * .1, uMidY + uCap * .1, p.y)
										 )
									 : softColor(p)) *
		glow(d, uCap * .20) * .055;
	/* the line both projectors collapse to */
	float g = uTime - uHitTime, ly = (uNameBox.y + uNameBox.w) * .5;
	if (g > 0.) {
		c += vec3(1.5) * exp(-abs(p0.y - ly) / (1.2 + g * 5.)) * exp(-g * 7.) *
			smoothstep(
					 g * uSize.x * 4., g * uSize.x * 4. - 80., abs(p0.x - uSize.x * .5)
			);
	}
	float roll = fract(uTime * .11) * 1.5 - .25;
	c *= 1. + .16 * exp(-pow((p0.y / uSize.y - roll) * 7., 2.));
	c += vec3(.006, .002, .007) * (.6 + .8 * ln * uBleed);
	return c * uLamp *
		mix(.42 + .4 * smoothstep(1., .7, uTime), 1.,
				smoothstep(uHitTime - .02, uHitTime + .25, uTime));
}
