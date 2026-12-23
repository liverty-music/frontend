/* Horizon: the record is a dark world, the words ride its edge, and the light
 * comes up behind the name. */
vec3 scene(vec2 p0) {
	vec2 j = tear(p0, uBleed), p = p0 + j;
	float fl = uFilm.x, h = uFilm.w, hz = fl - h,
				cx = uSize.x * .5 + uPointer.x * 14., F = uSize.y * 1.1, dr = uFilm.z,
				su = uLight.y;
	vec2 sun = vec2(cx + uPointer.x * 10., uLight.x), e = p0 - sun;
	float L = length(e * vec2(.62, 1.)), g = uTime - uHitTime;
	vec3 tint =
				 mix(LAMP_MAGENTA, LAMP_LIME, smoothstep(-.20, .20, e.x / uSize.x)),
			 c = vec3(.003, .0015, .005);
	/* light behind the letters: a hot core, a thin flare, and shafts cut by the
	 * letters themselves */
	float jit = hash2(p0 + fract(uTime) * 31.), ry = 0.;
	/* only the stretch near the light counts, so all samples go there */
	vec2 sp_ = p - sun;
	float eL = length(sp_ * vec2(.55, 1.)) / (uSize.y * .13),
				uM = min(1., 4. / max(eL, .01)), u0 = min(.06, uM * .5);
	for (int i = 0; i < 6; i++) {
		float u = mix(u0, uM, (float(i) + jit) / 6.);
		ry += (1. - cover(nameDistance(sun + sp_ * u))) * exp(-eL * u) *
			(.65 + .37 * u);
	}
	ry *= (uM - u0) / 5.64;
	float an = atan(e.y, e.x),
				fan = .10 +
		2.6 * smoothstep(.30, .85, noise(vec2(an * 7. + 20., uTime * .22))) *
			(.35 + .65 * noise(vec2(an * 21. + 60., uTime * .35 + 9.)));
	vec3 sky = tint *
			(ry * 2.3 * fan * exp(-L / (uSize.y * .62)) +
			 .10 * exp(-L / (uSize.y * .17))) +
		vec3(1., .93, .97) * (1.1 * exp(-L / (uSize.y * .034)));
	sky += mix(tint, vec3(1), .35) * exp(-abs(e.y) / (uSize.y * .0045)) *
		exp(-abs(e.x) / (uSize.x * .24)) * .8;
	c += sky * su;
	float dy = p0.y - hz;
	if (dy > 1.5) {
		float z = h / dy;
		vec2 w = vec2((p0.x - cx) * z, (z - 1.) * F);
		float r = length(w), a = atan(w.y, w.x), x = r / dr;
		float per = mix(8., 24., smoothstep(.65, 1.8, z)),
					foot = F / h * z * z * abs(w.y) / max(r, 1.) + z,
					vis = smoothstep(2., 4.5, per / foot);
		float sh = g > 0.
			? exp(-pow((r - g * uSize.x * .95) / (uSize.x * (.018 + g * .05)), 2.)) *
				exp(-g * 2.4)
			: 0.;
		float gr =
						mix(.45, pow(.5 + .5 * sin(r * 6.28318 / per + sh * 5.), 1.6), vis),
					s = .35 + .65 * noise(vec2(r * .055, 3.)),
					body = smoothstep(.205, .215, x) * (1. - .8 * trackGap(x));
		float sp = .62 +
			.76 * noise(vec2(r * .02 + 4., (cos(a + uFilm.y) + 1.) * 5.)) *
				noise(vec2(sin(a + uFilm.y) * 5. + 9., r * .013));
		float on = smoothstep(foot, -foot, r - dr), sw = .16 * sin(uTime * .45);
		float lit = (.15 + .85 * gr) * s * body;
		vec3 v = vec3(.004, .002, .006) * (1. + gr);
		v += (LAMP_MAGENTA * bow(a, 1.571 + .66 + sw, 22.) +
					LAMP_LIME * bow(a, 1.571 - .66 + sw, 22.)) *
			.40 * lit * sp;
		v += mix(tint, vec3(1), .55) *
			(bow(a, 1.571, 90.) * .85 + bow(a, 1.571, 18.) * .16) * lit * su;
		v += (tint + .35) * sh * (.25 + .75 * gr) * body * 1.3;
		float lb = smoothstep(foot, -foot, r - dr * .20);
		v = mix(
			v,
			vec3(.010, .004, .014) +
				(sin(a + uFilm.y) > 0. ? LAMP_MAGENTA : LAMP_LIME) * .07,
			lb
		);
		v += tint * .35 * exp(-pow((r - dr * .20) / (foot + 1.), 2.));
		float ln = exp(-pow((r - dr) / (foot * 1.1 + .8), 2.)),
					near = exp(-abs(e.x) / (uSize.x * .17));
		vec3 rim =
			ln * (tint * (.42 + 1.2 * near * su) + vec3(1) * near * near * 1.5 * su);
		/* strobe dots on the edge of the platter carry the rotation */
		float dt = 0.;
		if (x > 1.012 && x < 1.06) {
			float u = (a + uFilm.y) * 150. / 6.28318,
						q = fract((x - 1.012) / .024) - .5;
			dt = smoothstep(.42, .2, length(vec2(fract(u) - .5, q))) *
				smoothstep(5., 1.6, foot / (dr * .012));
		}
		c = mix(c, v, on) + rim + tint * dt * (.35 + .8 * near * su);
		c += tint * ry * .45 * su * on * exp(-max(p0.y - fl, 0.) / (uSize.y * .14));
		/* the words in the lacquer: sharp where they stand, drawn out towards the
		 * viewer */
		if (p0.y > fl) {
			vec3 rf = vec3(0);
			float k = p0.y - fl;
			for (int i = 0; i < 4; i++) {
				float f = (float(i) + jit) / 4.;
				vec2 q = vec2(
					p.x + (gr - .5) * 2. * vis + sh * 9., fl - k * (1. + f * .42) - j.y
				);
				vec4 kk = wordDistances(q);
				rf += cover(nearest(kk)) *
					mix(wordColor(kk) * 1.25, mix(wordColor(kk), vec3(1), .45), uHit) *
					(1. - f * .5);
			}
			c += rf / 3. * .80 * exp(-k / (uCap * .62)) * (.22 + .78 * gr) * on;
		}
	}
	/* dust hanging in the light */
	vec2 dq = vec2(p0.x + sin(uTime * .3 + p0.y * .01) * 14., p0.y + uTime * 9.) /
		(uSize.y * .075),
			 id = floor(dq), dh = hash22(id);
	vec2 df = fract(dq) - .2 - .6 * dh;
	c += tint * smoothstep(.030, .0, length(df)) * step(.62, dh.x) *
		(.3 + .7 * sin(uTime * 1.3 + dh.y * 40.)) * exp(-L / (uSize.y * .42)) * .9 *
		su * step(p0.y, fl);
	/* the letters are solid: their sides run back towards the light */
	float wall = 0., wf = 0., d0 = nameDistance(p);
	vec2 wq = p;
	if (d0 > -1.5 && p0.y < fl + 1.) {
		for (int i = 1; i <= 8; i++) {
			float f = (float(i) - .5 * jit) / 8.;
			vec2 q = sun + (p - sun) / (1. - .050 * f);
			if (q.y < fl && nameDistance(q) < .4) {
				wall = 1.;
				wf = f;
				wq = q;
				break;
			}
		}
	}
	c *= 1. - .5 * smoothstep(uCap * .10, 0., d0) * step(p0.y, fl);
	c = mix(
		c, nameColor(wq) * (.62 - .46 * wf) + vec3(.01, .004, .012),
		wall * step(p0.y, fl + 1.)
	);
	float yy = clamp((p.y - uNameBox.y) / (uNameBox.w - uNameBox.y), 0., 1.);
	vec3 face = mix(
		nameColor(p) * 1.45,
		vec3(1.38) - vec3(.10, .22, .13) * pow(abs(yy * 2. - 1.), 2.), uHit
	);
	return inked(c, p, face, .8 + uBleed * uCap * .07);
}
