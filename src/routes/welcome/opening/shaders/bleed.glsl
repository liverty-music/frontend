/* The electric bleed: how far the picture at p is torn away, with strength g.
 */
vec2 tear(vec2 p, float g) {
	if (g < .002) {
		return vec2(0);
	}
	float f = floor(uTime * 26.), y = bleedAcross(p);
	float fine = (hash2(vec2(floor(y / 3.) + 400., f)) - .5) * 2.;
	float band = floor(y / (uSize.y / 38.) + hash1(f) * 3.) + 80.;
	float big = hash2(vec2(band, floor(uTime * 7.5)));
	/* a strip that moves is torn backwards more often than forwards */
	float tear = big > 1. - max(g - .25, 0.) * .55
		? (hash2(vec2(band + 3., f)) - (uBleedField.z < .5 ? .5 : .32)) * uSize.x *
			.24 * g
		: 0.;
	float patchy = smoothstep(.35, .8, noise(vec2(y * .018 + 20., uTime * 9.)));
	float off = fine * (1.6 + 9. * g) * g * patchy + tear;
	vec2 v = p - uBleedField.xy;
	float r = length(v);
	if (uBleedField.z < .5) {
		return bleedDirection(p) * off;
	}
	if (uBleedField.z < 1.5) {
		return rot(-off * uBleedField.w / max(r, uSize.y * .22)) * v - v;
	}
	return bleedDirection(p) * off * min(1., r / (uSize.y * .40));
}
