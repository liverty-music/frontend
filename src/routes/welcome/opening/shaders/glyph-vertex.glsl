#version 300 es
/* One letter of the moving words. */
precision highp float;
uniform vec2 uSize;
/* the centre x and y, the size and the rotation */
uniform vec4 uGlyph;
/* the cell of the letter in em, and its stretch */
uniform vec2 uCell, uScale;
out vec2 uv;
out vec2 e;
out vec2 sp;
mat2 rot(float a) {
	float c = cos(a), s = sin(a);
	return mat2(c, -s, s, c);
}
void main() {
	vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
	uv = q;
	e = (q - .5) * uCell;
	sp = uGlyph.xy + rot(-uGlyph.w) * (e * uGlyph.z * uScale);
	gl_Position = vec4(sp.x / uSize.x * 2. - 1., 1. - sp.y / uSize.y * 2., 0, 1);
}
