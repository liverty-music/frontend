/* The record of Beam, whole on the screen while it waits; the tap brings it to
 * the size it has in the film. */
float radius() {
	float waiting = min(uSize.x * .45, uSize.y * .36), film = max(uSize.x * .47, uSize.y * .42);
	return mix(waiting, film, easeOut(tapped() / .34)) * (1. - .03 * uPress);
}
vec2 lamps() {
	return vec2(2.2, -.864) + vec2(.10 * sin(uTime * .7), .10 * sin(uTime * .6 + 2.)) * (1. - isTapped());
}
/* the label in the middle: two arcs that show how the record turns */
vec3 label(vec2 v, float dr, float spin, float light) {
	float r = length(v) / dr, a = atan(v.y, v.x) - spin, px = 1. / dr;
	float inside = smoothstep(.285, .285 - 2. * px, r);
	float line = smoothstep(2.2 * px, .6 * px, abs(r - .225));
	float h = mod(a, 6.2831853);
	vec3 c = vec3(.010, .006, .014) * inside;
	c += A * line * smoothstep(.0, .05, h) * smoothstep(2.5, 2.3, h) * .8 * light;
	c += B * line * smoothstep(3.14, 3.2, h) * smoothstep(5.64, 5.44, h) * .7 * light;
	c += vec3(.5) * smoothstep(2. * px, .5 * px, abs(r - .022)) * light;
	return c * leave(0., .16);
}
vec3 disc(vec2 v, float dr, vec2 d, float n, float light, float spin) {
	float a = atan(v.y, v.x);
	vec3 c = max(vinyl(v, dr, d.x, d.y, n) * 2.1 - vec3(.012, .006, .016), 0.);
	c *= .8 + .4 * noise(vec2(cos(a - spin), sin(a - spin)) * 4. + 40. + length(v) / dr * 3.);
	return c * light + label(v, dr, spin, min(light, 1.));
}
/* The needle hangs over the record, sinks, nearly touches it, and lifts again.
 * The arm is one plain solid of champagne gold, drawn with a ray per pixel.
 * Lengths are radii of the record, z points at the visitor; a height moves a
 * point up the screen, so the tip under the arm can be seen from above. */
const float K = 1.5;    /* larger than life, to read on a phone */
const float AT = .25;   /* the angle of the tip on the record */
const float TRACK = .79;
const vec3 RAY = vec3(.17, -.80, -1.);
const vec2 HEAD = vec2(.2474, -.9689); /* along the groove, to the back */
const vec2 SIDE = vec2(.9689, .2474);
float lift, pixel;
vec2 tip;
/* a rod from a to b whose thickness runs from ra to rb */
float cone(vec3 p, vec3 a, vec3 b, float ra, float rb) {
	vec3 q = p - a, d = b - a;
	float h = clamp(dot(q, d) / dot(d, d), 0., 1.);
	return length(q - d * h) - mix(ra, rb, h);
}
float join(float a, float b, float k) {
	float h = max(k - abs(a - b), 0.) / k;
	return min(a, b) - h * h * k * .25;
}
vec2 nearer(vec2 a, vec2 b) { return a.x < b.x ? a : b; }
/* distance, and what it is: 1 the arm, 2 its accent, 4 the tip */
vec2 model(vec3 q) {
	const vec3 FAR = vec3(2.9, 0., .22);
	/* champagne gold: a slim swung tube with a short barrel at its end */
	float s = clamp((q.x - .20) / 1.05, 0., 1.);
	vec3 t = q; t.y -= .105 * (s * s * (3. - 2. * s)) - .030 * sin(s * 6.2831853);
	float d = cone(t, vec3(.17, 0., .140), FAR, .0110, .0150) * .93;
	float barrel = cone(q, vec3(.030, 0., .132), vec3(.165, 0., .140), .0215, .0215);
	d = join(d, barrel, .014);
	d = max(d, .0022 - abs(q.x - .128) - step(.05, length(q.yz - vec2(0., .138))));
	return nearer(vec2(d, 1.), vec2(cone(q, vec3(0., 0., .003), vec3(.018, 0., .118), .0018, .0046), 4.));
}
vec2 solid(vec3 p) {
	vec2 g = p.xy - tip;
	float back = clamp(dot(g, HEAD), 0., 2.4);
	vec2 d = model(vec3(dot(g, HEAD), dot(g, SIDE), p.z - lift * (1. - back / 2.6)) / K);
	return vec2(d.x * K, d.y);
}
/* what a surface mirrors: a magenta lamp on the left, a lime one on the right
 * and a long white light above */
vec3 room(vec3 r, float rough) {
	float e = mix(34., 4., rough);
	vec3 c = A * pow(max(dot(r, normalize(vec3(-.86, .22, .40))), 0.), e) * 1.3;
	c += B * pow(max(dot(r, normalize(vec3(.88, .10, .40))), 0.), e);
	float w = mix(.05, .34, rough);
	c += vec3(1., .96, 1.02) * exp(-sq((r.x + .20) / w)) * smoothstep(.0, .9, r.z) * mix(1.5, .45, rough);
	return c;
}
/* colour, and how much of what lies behind it hides */
vec4 material(vec3 p, vec3 dir, float what, float near) {
	vec2 e = vec2(1., -1.) * max(pixel * .5, .0010);
	vec3 n = normalize(e.xyy * solid(p + e.xyy).x + e.yyx * solid(p + e.yyx).x + e.yxy * solid(p + e.yxy).x + e.xxx * solid(p + e.xxx).x);
	vec2 g = p.xy - tip;
	float along = dot(g, HEAD) / K, rim = pow(1. - max(dot(n, -dir), 0.), 3.), hide = 1.;
	vec3 r = normalize(reflect(dir, n) + vec3((g - HEAD * .3) * vec2(.9, .5), 0.));
	vec3 c;
	if (what > 3.5) c = vec3(.34, .33, .37) * (.5 + .5 * n.z) + room(r, .2) + vec3(1.1) * near;
	else {
		vec3 gold = vec3(1., .69, .37);
		c = gold * (vec3(.050) * (.6 + n.z) + vec3(dot(room(r, .10), vec3(.34, .33, .33))) * 1.25 + vec3(dot(room(r, .55), vec3(.34, .33, .33))) * .50) + room(r, .06) * .16;
	}
	/* the light that wakes in the groove shines up at it */
	vec3 l = vec3(tip, .004) - p; float far = length(l);
	c += mix(B, vec3(1.), .55) * near * max(dot(n, l / far) * .8 + .2, 0.) * .008 / (far * far + .010);
	return vec4(c, hide);
}
/* a ray along dir; coverage in the last value, so that edges stay smooth */
vec4 trace(vec3 from, vec3 dir, float reach, float px, float near) {
	float t = 0., best = 1e3, at = 0., what = 0.;
	for (int i = 0; i < 36; i++) {
		vec2 d = solid(from + dir * t);
		if (d.x < best) { best = d.x; at = t; what = d.y; }
		if (d.x < px * .25 || t > reach) break;
		t += d.x;
	}
	float shown = smoothstep(px * 1.1, px * .25, best);
	if (shown <= 0.) return vec4(0);
	vec4 m = material(from + dir * at, dir, what, near);
	return vec4(min(m.rgb, vec3(2.)) * shown, m.a * shown);
}
float shade(vec3 p, vec3 l) {
	float s = 1., t = .012;
	for (int i = 0; i < 14; i++) {
		float d = solid(p + l * t).x;
		s = min(s, .5 + .5 * d / (.10 * t + .003));
		if (s < 0. || t > .8) break;
		t += clamp(d, .014, .08);
	}
	s = clamp(s, 0., 1.);
	return s * s * (3. - 2. * s);
}
/* how far p is from everything the arm can cover, to leave the rest alone */
float around(vec2 p, vec2 a, vec2 b, float r) {
	vec2 q = p - a, d = b - a;
	return length(q - d * clamp(dot(q, d) / dot(d, d), 0., 1.)) - r;
}
vec3 scene(vec2 p) {
	vec2 o = middle(), v = p - o;
	float dr = radius(), r = length(v), a = atan(v.y, v.x) - AT, px = 1. / (dr * uPixelRatio);
	float down = mix(uBeat, 1., max(uPress * .8, smoothstep(0., .15, tapped()) * isTapped()));
	float near = smoothstep(.55, 1., down);
	lift = .17 * (1. - down);
	pixel = px;
	tip = TRACK * vec2(cos(AT), sin(AT));
	vec2 g = v / dr;
	vec3 c = disc(v, dr, lamps(), 20., .78 + .2 * down, uSpin);
	float on = smoothstep(dr, dr - 2., r), show = leave(.10, .30);
	/* light wakes in the one groove under the tip, and runs round after the tap */
	a = abs(mod(a + 3.14159, 6.28318) - 3.14159);
	float run = tapped() * 16., off = r - dr * TRACK, line = max(1.1, dr * .0045);
	float thread = exp(-sq(off / (line + 24. * tapped()))) + .16 * exp(-abs(off) / (line * 7.));
	vec3 tint = mix(A, B, smoothstep(-.5, .5, sin(atan(v.y, v.x) + 1.2)));
	c += mix(tint, vec3(1.), .55 * exp(-a * 7.) * (1. - isTapped())) * thread * on *
		(near * (exp(-a * 3.2) * 1.5 + .10) + 3. * isTapped() * smoothstep(run, run - .8, a));
	if (show > 0.) {
		float height = lift + .2 * K;
		vec2 end = tip + HEAD * 4.2, rise = RAY.xy * height;
		/* its shadow falls to the lower right, and comes back to it as it sinks */
		vec3 sun = normalize(vec3(-.46, -.42, .78));
		vec2 fall = -sun.xy / sun.z * height;
		float beside = dot(g - tip, SIDE);
		if (on > 0. && beside > -.14 && beside < .62)
			c *= mix(1., .12 + .88 * shade(vec3(g, .001), sun), show);
		if (around(g, tip, end, .10) < 0. || around(g, tip + rise, end + rise, .24) < 0.) {
			vec3 dir = normalize(RAY);
			float top = height + .10;
			vec4 m = vec4(0);
			for (int i = 0; i < 4; i++) {
				/* four rays a pixel: the highlights are finer than one */
				vec2 j = (i == 0 ? vec2(.125, .375) : i == 1 ? vec2(-.375, .125) : i == 2 ? vec2(-.125, -.375) : vec2(.375, -.125)) * px;
				m += trace(vec3(g + j - RAY.xy * top, top), dir, top * length(RAY), px * .6, near) * .25;
			}
			c = c * (1. - m.a * show) + m.rgb * show;
		}
		float q = length(p - o - tip * dr) / dr;
		c += mix(B, vec3(1.), .6) * (exp(-q / .010) * 1.1 + exp(-q / .07) * .10) * near * near * show;
	}
	return c * leave(.14, .46);
}
