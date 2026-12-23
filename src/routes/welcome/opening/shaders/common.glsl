#version 300 es
precision highp float;
precision highp sampler2D;
/* What every shader of the opening shares. Lengths are CSS pixels, times are
seconds of the film, colours are linear light. opening-renderer.ts sets each
uniform a shader uses. */
/* the size of the picture, and the device pixels per CSS pixel */
uniform vec2 uSize;
uniform float uPixelRatio;
/* the film's time, and the moment the words meet */
uniform float uTime, uHitTime;
/* 0 to 1: the strength of the bleed, whether the words have met, whether
 * LIBERTY takes the colour of LIVE, the light at the start, and how far the
 * visitor has scrolled away */
uniform float uBleed, uHit, uFuse, uLamp, uScrolled;
/* 1 for the still picture of reduced motion */
uniform float uStill;
/* the height of a capital of LIVERTY, the line between LIVERTY and MUSIC, the
 * top of the crowd, the largest distance the word buffer holds */
uniform float uCap, uMidY, uCrowdY, uFar;
uniform float uBloom;
/* left, top, right and bottom of the finished name */
uniform vec4 uNameBox;
/* values of the film's own (opening-films.ts, "values" and "light") */
uniform vec4 uFilm;
uniform vec2 uLight;
/* the bleed: centre x and y, kind, value. Kind 0 is a straight line at the
 * angle "value", 1 follows the circle round the centre, 2 the rays from it; for
 * 1 and 2 the value is 1 or -1, the way it runs */
uniform vec4 uBleedField;
/* the pointer, -1 to 1 */
uniform vec2 uPointer;
/* the words, one per channel, as distances; and the scene the post pass reads
 */
uniform sampler2D uWords, uPicture;
/* the brand's colours, from the tokens */
uniform vec3 uMagenta, uLime, uBlue;
float hash1(float n) {
	return fract(sin(n * 127.1) * 43758.5453);
}
float hash2(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}
vec2 hash22(vec2 p) {
	float n = hash2(p);
	return vec2(n, hash2(p + n + 7.1));
}
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3. - 2. * f);
	return mix(
		mix(hash2(i), hash2(i + vec2(1, 0)), f.x),
		mix(hash2(i + vec2(0, 1)), hash2(i + 1.), f.x), f.y
	);
}
float fbm(vec2 p) {
	float s = 0., a = .5;
	for (int i = 0; i < 4; i++) {
		s += a * noise(p);
		p = p * 2.03 + 11.7;
		a *= .5;
	}
	return s;
}
mat2 rot(float a) {
	float c = cos(a), s = sin(a);
	return mat2(c, -s, s, c);
}
/* the distance to each word at p, in CSS pixels, negative inside a letter */
vec4 wordDistances(vec2 p) {
	vec2 u = p / uSize;
	return textureLod(uWords, vec2(u.x, 1. - u.y), 0.);
}
/* the distance to the nearest word */
float nearest(vec4 c) {
	return min(min(c.x, c.y), min(c.z, c.w));
}
float nameDistance(vec2 p) {
	return nearest(wordDistances(p));
}
/* the colour of the nearest word; where magenta and lime meet, their light adds
 * up to white */
vec3 wordColorAt(vec4 c, float k) {
	float m = nearest(c);
	vec4 w = exp(-(c - m) / k);
	w.x *= 1.02;
	w /= w.x + w.y + w.z + w.w;
	float a = w.x + w.y * uFuse, b = w.y * (1. - uFuse) + w.z;
	float h = clamp(w.w + 2.5 * a * b, 0., 1.);
	return mix((uMagenta * a + uLime * b) / max(a + b, .001), vec3(1), h);
}
vec3 wordColor(vec4 c) {
	return wordColorAt(c, 1. + uFar * .055);
}
vec3 nameColor(vec2 p) {
	return wordColor(wordDistances(p));
}
vec3 softColor(vec2 p) {
	vec4 c = wordDistances(p);
	float m = nearest(c);
	vec4 w = exp(-(c - m) / (uCap * .10));
	w /= w.x + w.y + w.z + w.w;
	float a = w.x + w.y * uFuse, b = w.y * (1. - uFuse) + w.z;
	return uMagenta * a + uLime * b + vec3(w.w);
}
float glow(float d, float w) {
	return exp(-max(d, 0.) / w) * smoothstep(uFar, uFar * .35, d);
}
/* bleedDirection: unit vector of the bleed at p; bleedAcross: the coordinate
 * across it, which numbers the torn strips */
vec2 bleedDirection(vec2 p) {
	vec2 v = p - uBleedField.xy, r = v / max(length(v), 1.);
	return uBleedField.z < .5 ? vec2(cos(uBleedField.w), sin(uBleedField.w))
		: uBleedField.z < 1.5   ? vec2(-r.y, r.x) * uBleedField.w
														: r * uBleedField.w;
}
float bleedAcross(vec2 p) {
	vec2 v = p - uBleedField.xy;
	return uBleedField.z < .5
		? p.y * cos(uBleedField.w) - p.x * sin(uBleedField.w)
		: uBleedField.z < 1.5 ? length(v)
													: atan(v.y, v.x) * uSize.y * .5;
}
/* how far magenta and lime slip apart: sideways at rest, along the bleed while
 * it runs */
vec2 fringe(vec2 p, float ca) {
	return ca * mix(vec2(1, 0), bleedDirection(p), smoothstep(0., .08, uBleed));
}
