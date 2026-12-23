/* Writes a letter into the channel of its word, as a distance. */
uniform vec4 uGlyph, uChannel;
uniform vec2 uScale;
/* the letter and the one it turns into, and how far it has turned */
uniform sampler2D uShape, uShapeTo;
uniform float uMorph;
/* a cut through the letter, and the lines between which it shows */
uniform vec3 uCut;
uniform vec2 uClip;
/* thinner by this much, the share of lines missing, and whether pieces drop out
 * (Signal) */
uniform float uErode, uDropLines, uChips;
in vec2 uv;
in vec2 e;
in vec2 sp;
out vec4 o;
void main() {
	float k = uGlyph.z * min(uScale.x, uScale.y);
	float d =
		mix(textureLod(uShape, uv, 0.).r, textureLod(uShapeTo, uv, 0.).r, uMorph) *
		k;
	if (dot(uCut.xy, uCut.xy) > 0.) {
		d = max(d, (dot(e, uCut.xy) - uCut.z) * k);
	}
	d += uErode;
	float Dl = min(uFar, .27 * k);
	d = mix(d, uFar, smoothstep(.55 * Dl, Dl, d));
	if (uClip.y > uClip.x) {
		d = max(d, min(max(uClip.x - sp.y, sp.y - uClip.y), uFar));
	}
	if (uDropLines > 0. && hash2(vec2(floor(sp.y / 4.), floor(uTime * 8.))) < uDropLines) {
		d = uFar;
	}
	/* chips (Signal only): short pieces of the torn lines drop out in clusters
	 * and leave a trace of dots */
	float ck = uChips * smoothstep(.12, .75, uBleed);
	if (ck > 0.) {
		float tk = floor(uTime * 9.), row = floor(sp.y / (uSize.y / 84.)) + 300.,
					len = mix(.018, .10, hash2(vec2(row, 3.))) * uSize.x,
					col = floor(sp.x / len + hash2(vec2(row, tk)) * 9.) + 300.;
		float many = smoothstep(.30, .72, noise(sp / (uSize.y * .13) + tk * 3.7)),
					n = hash2(vec2(row + tk * 7., col));
		if (n < ck * many * .95) {
			d =
				max(d, n < .35 * ck ? (length(fract(sp / 5.) - .5) - .17) * 5. : uFar);
		}
	}
	o = mix(vec4(uFar), vec4(min(d, uFar)), uChannel);
}
