/* Runs the scene of the film for every pixel. */
out vec4 o;
void main() {
	vec2 p =
		vec2(gl_FragCoord.x, uSize.y * uPixelRatio - gl_FragCoord.y) / uPixelRatio;
	o = vec4(max(scene(p), 0.), 1.);
}
