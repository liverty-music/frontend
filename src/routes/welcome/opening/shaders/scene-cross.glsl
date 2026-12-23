/* Cross: a live stage. Beams from the truss, rays through the letters, confetti
 * and a crowd. */
float smin2(float a, float b, float k) {
	float h = clamp(.5 + .5 * (b - a) / k, 0., 1.);
	return mix(b, a, h) - k * h * (1. - h);
}
float crowd(vec2 p, float base, float s, float seed) {
	float d = 1e5;
	float x = p.x / s + seed * 7.3;
	float bob = uTime * 3.14159 * 2.;
	for (int i = -1; i <= 1; i++) {
		float id = floor(x) + float(i);
		vec2 h = hash22(vec2(id, seed));
		float up = abs(sin(bob * .5 + h.x * 1.1)) * .16;
		vec2 c = vec2(
			(id + .5 + (h.x - .5) * .5 - seed * 7.3) * s, base - (h.y * .5 + up) * s
		);
		vec2 q = (p - c) / s;
		d = min(d, length(q * vec2(1.08, .92)) - .275);
		vec2 b = (q - vec2(0, 1.0)) / vec2(.70, .66);
		d = smin2(d, (length(b) - 1.) * .62, .14);
		if (h.x > .5) {
			float sg = h.y > .5 ? 1. : -1.;
			float sw = .10 * sin(bob * .5 + h.y * 6.);
			vec2 a = vec2(sg * .48, .62), m = vec2(sg * (.66 + .10 * h.y), .06),
					 e = vec2(sg * (.44 + .35 * h.x - .2) + sw, -.52 - .22 * h.y);
			vec2 pa = q - a, ba = m - a;
			float k = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
			float ar = length(pa - ba * k) - mix(.14, .105, k);
			pa = q - m;
			ba = e - m;
			k = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
			ar = smin2(ar, length(pa - ba * k) - mix(.105, .07, k), .05);
			ar =
				smin2(ar, length((q - e - vec2(0, -.05)) * vec2(1., .85)) - .095, .05);
			d = smin2(d, ar, .06);
		}
	}
	return d * s;
}
vec3 paper(vec2 p) {
	vec3 c = vec3(0);
	float g = uTime - uHitTime;
	if (g < 0.) {
		return c;
	}
	for (int i = 0; i < 3; i++) {
		float fi = float(i), s = 58. + fi * 38.;
		vec2 q = p;
		q.y -= uTime * (34. + 22. * fi) - exp(-g * 2.6) * uSize.y * .7;
		q.x += sin(uTime * .8 + fi * 2. + p.y * .006) * 18.;
		vec2 id = floor(q / s), r = hash22(id + fi * 31.);
		vec2 f = (fract(q / s) - .2 - .6 * r) * s;
		float a = uTime * (1.5 + 3. * r.x) + r.y * 20.;
		f = rot(a * .5) * f;
		f.x /= .25 + .75 * abs(cos(a));
		float w = 2.2 + fi * 1.5;
		vec2 b = smoothstep(vec2(w, w * .55) + .9, vec2(w, w * .55), abs(f));
		float gl = pow(abs(sin(a)), 6.);
		c += (mix(uMagenta, uLime, step(.5, r.x)) * .16 + gl * vec3(1.1)) * b.x *
			b.y * step(.60, r.y);
	}
	return c * smoothstep(0., .25, g);
}
vec3 scene(vec2 p0) {
	float ig = uLamp;
	vec2 p = p0 + tear(p0, uBleed) * .9;
	vec2 C = vec2(uSize.x * .5, (uNameBox.y + uNameBox.w) * .5);
	vec3 c = vec3(.0012, .0014, .005);
	float haze = .35 + .95 * fbm(p * .0048 + vec2(uTime * .07, uTime * .03));
	/* moving heads on the truss, locked to the beat */
	float bt = uTime * 1.0472;
	for (int i = 0; i < 8; i++) {
		float f = float(i), x = (f + .5) / 8.;
		vec2 o2 = vec2(x * uSize.x, -24.);
		float on =
			smoothstep(.12 + .07 * abs(f - 3.5), .2 + .07 * abs(f - 3.5), uTime);
		float ang = (x - .5) * -1.25 +
			sin(bt + abs(f - 3.5) * .55) * .42 * (f < 3.5 ? 1. : -1.);
		ang *= mix(.15, 1., smoothstep(.5, 1.2, uTime));
		vec2 q = rot(-ang) * (p - o2);
		float w = 5. + q.y * .055;
		float b = exp(-pow(q.x / w, 2.)) * step(0., q.y) *
			(26. / (26. + q.y * .12)) * smoothstep(uSize.y * 1.1, 0., q.y);
		float fm = mod(f, 4.);
		vec3 col = fm < .5 ? uMagenta : fm == 2. ? uLime * .8 : uBlue * .5;
		c += (col * .42 + .035) * b * haze * on * mix(.9, .62, uHit);
		c += col * exp(-length(p - o2 - vec2(0, 24.)) / 9.) * on;
	}
	/* volumetric rays through the letters */
	vec2 Lp = C +
		vec2(sin(uTime * .55) * uNameBox.z * .22 + uPointer.x * uSize.x * .12,
				 uCap * .25 + uPointer.y * 20.);
	vec2 stride = (Lp - p) / 26. * .86;
	float jit = hash2(p0 + fract(uTime) * 61.);
	vec2 q = p + stride * jit;
	float dec = 1.;
	vec3 ray = vec3(0);
	for (int i = 0; i < 26; i++) {
		float d = nameDistance(q);
		ray += softColor(q) * smoothstep(1.5, -1.5, d) * dec;
		q += stride;
		dec *= .93;
	}
	ray /= 26.;
	ray *= mix(
		vec3(1), vec3(1., .62, 1.),
		smoothstep(.0, .6, (ray.g - ray.r) / (ray.g + ray.r + .001))
	);
	float swell = 1. + .10 * sin(uTime * 6.283);
	vec2 ad = p - Lp;
	float an = atan(ad.y, ad.x);
	float sh = .30 +
		1.1 * pow(noise(vec2(an * 9. + sin(uTime * .55) * 1.5, uTime * .35)), 1.6) +
		.55 * pow(noise(vec2(an * 31. - uTime * .4, 3.)), 3.);
	ray = (ray * ray * 2.6 + ray * .20) * sh *
		mix(1., .45, smoothstep(.2 * uSize.x, .75 * uSize.x, length(ad)));
	c += ray * 2.5 * haze * (uHit + .30 * ig * (1. - uHit)) * swell;
	float d = nameDistance(p);
	float ca = 1. + uBleed * 9.;
	float ma = smoothstep(.8, -.8, nameDistance(p + fringe(p, ca)));
	vec3 m = vec3(ma, smoothstep(.8, -.8, nameDistance(p - fringe(p, ca))), ma);
	vec3 face =
		mix(nameColor(p), vec3(1., .93, .97), .80) * (1.15 + .25 * sin(p.y * 1.6));

	vec3 fc = mix(mix(nameColor(p), vec3(1), .10) * 1.5, face * 1.35, uHit);
	c = mix(c, fc * max(uHit, ig), m * max(uHit, ig));
	c += nameColor(p) * exp(-abs(d) / 2.) * (.5 * ig + .7 * uHit);
	c += softColor(p) * glow(d, uCap * .16) * (.10 * ig + .24 * uHit);
	c += paper(p0);
	/* the crowd in front of the stage */
	float s = clamp(uSize.x / 10., 50., 112.);
	float by = uCrowdY;
	for (int k = 0; k < 3; k++) {
		float fk = float(k);
		float sz = s * (.52 + .34 * fk);
		float bs = by + fk * s * .60;
		float dd = min(crowd(p0, bs, sz, fk + 1.), bs + sz * 1.05 - p0.y);
		float topL =
			clamp((crowd(p0 - vec2(0, 3.), bs, sz, fk + 1.) - dd) / 3., 0., 1.);
		float in_ = smoothstep(.7, -.7, dd);
		float upf = smoothstep(sz * .55, -sz * .2, p0.y - bs);
		vec3 rim =
			mix(
				uLime * .7, uMagenta, .5 + .5 * sin(p0.x / uSize.x * 6. + uTime * .5)
			) *
			exp(-abs(dd) / (1.1 + fk * 1.2)) * (.01 + .30 * uHit) * upf * topL *
			topL * (1.1 - fk * .3);
		c = mix(c, vec3(.0022, .0012, .006) * (2.6 - fk), in_);
		c += rim * in_;
	}
	return c;
}
