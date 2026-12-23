/* The last pass: bloom, the smear of the bleed, the fade while the visitor
 * scrolls away, and the tone. */
out vec4 o;
vec3 bl(vec2 u, float l) {
	vec2 s = vec2(exp2(l)) / (uSize * uPixelRatio) * .5;
	return (textureLod(uPicture, u + s, l) + textureLod(uPicture, u - s, l) +
					textureLod(uPicture, u + vec2(s.x, -s.y), l) +
					textureLod(uPicture, u + vec2(-s.x, s.y), l))
					 .rgb *
		.25;
}
void main() {
	vec2 u = gl_FragCoord.xy / (uSize * uPixelRatio);
	vec2 p = vec2(u.x, 1. - u.y) * uSize;
	vec3 c = textureLod(uPicture, u, 0.).rgb;
	/* chroma bleed: colour smears sideways like an overloaded video line */
	if (uBleed > .01) {
		vec3 s = vec3(0);
		float ln =
			hash2(vec2(floor(bleedAcross(p) / 2.) + 400., floor(uTime * 24.)));
		vec2 dd = bleedDirection(p) * vec2(1., -1.) / uSize *
			clamp(uSize.x / 1100., .38, 1.) *
			(uBleedField.z > 1.5
				 ? min(1., length(p - uBleedField.xy) / (uSize.y * .40))
				 : 1.);
		for (int i = 1; i <= 7; i++) {
			vec2 f = dd * (float(i) / 7. * uBleed * (26. + 80. * ln));
			s.rb += textureLod(uPicture, u - f, 1.).rb;
			s.g += textureLod(uPicture, u + f * .8, 1.).g * .7;
		}
		c = mix(c, max(c, s / 7. * 1.5), min(uBleed * 1.3, 1.));
	}
	vec3 b = bl(u, 2.) * .30 + bl(u, 3.) * .26 + bl(u, 4.) * .22 +
		bl(u, 5.) * .18 + bl(u, 6.) * .12;
	c += b * uBloom;
	vec2 q = u - .5;
	c *= 1. - dot(q, q) * .75;
	if (uScrolled > 0.) {
		vec3 bb = bl(u, 3.) * .4 + bl(u, 4.) * .35 + bl(u, 5.) * .25;
		c = mix(c, bb, smoothstep(0., .6, uScrolled));
		c *= mix(1., .055, smoothstep(.1, .9, uScrolled));
	}
	float lu = dot(c, vec3(.25, .6, .15));
	c = max(mix(vec3(lu), c, 1.18), 0.);
	c = max(c - .0022, 0.);
	c = 1. - exp(-c * 1.25);
	c = pow(c, vec3(1. / 2.2));
	c = mix(c, c * c * (3. - 2. * c), .38);
	float g = hash2(gl_FragCoord.xy + fract(uTime * 7.) * 91.) - .5;
	c += g *
		(.022 +
		 .05 * uBleed * step(.5, hash2(vec2(floor(p.y / 2.), floor(uTime * 24.)))));
	o = vec4(c * smoothstep(0., .12, uTime + uStill), 1.);
}
