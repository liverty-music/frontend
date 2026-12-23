/* The two lamps over the record: the brand's colours, brightened. */
#define LAMP_MAGENTA (uMagenta * vec3(1.0636, 5., 1.5789))
#define LAMP_LIME (uLime * vec3(1.1806, 1.2821, 2.2222))
float bow(float a, float d, float n) {
	return pow(abs(cos(a - d)), n);
}
float cover(float d) {
	return smoothstep(.8, -.8, d);
}
float trackGap(float x) {
	vec4 e = (vec4(x) - vec4(.47, .60, .71, .87)) / .0045;
	vec4 g = exp(-e * e);
	return max(max(g.x, g.y), max(g.z, g.w));
}
/* black vinyl under one magenta and one lime lamp: the grooves stretch each
 * lamp into a bow */
vec3 vinyl(vec2 v, float dr, float d1, float d2, float n) {
	float r = length(v), a = atan(v.y, v.x), x = r / dr,
				g = .5 + .5 * sin(r * 1.55), s = .55 + .45 * noise(vec2(r * .35, 3.));
	float body = smoothstep(.29, .33, x) * (1. - .8 * trackGap(x));
	vec3 c = vec3(.007, .003, .010) * (1. + 1.4 * g);
	c += (LAMP_MAGENTA * bow(a, d1, n) + LAMP_LIME * bow(a, d2, n)) * .20 *
		(.25 + .75 * g) * s * body;
	c += (LAMP_MAGENTA * bow(a, d1, n * .35) + LAMP_LIME * bow(a, d2, n * .35)) *
		.55 * exp(-pow((r - dr + 2.) / 1.7, 2.));
	return c * smoothstep(1., -1., r - dr);
}
vec3 inked(vec3 c, vec2 p, vec3 face, float ca) {
	return mix(
		c, face,
		vec3(
			cover(nameDistance(p + fringe(p, ca))),
			cover(nameDistance(p - fringe(p, ca))),
			cover(nameDistance(p + fringe(p, ca)))
		)
	);
}
