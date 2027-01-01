/* The waiting picture's own values: seconds since the tap (-1 before it), where
 * the tap was, the finger (x, y, 0 to 1 how much it is there), how far it
 * presses, and a beat of 0 to 1 and a turn that opening-waiting.ts calculates. */
uniform float uTap, uPress, uBeat, uSpin;
uniform vec2 uTapAt;
uniform vec3 uFinger;
#define A (uMagenta * vec3(1.0636, 5., 1.6))
#define B (uLime * vec3(1.1806, 1.2821, 2.2222))
float tapped() { return max(uTap, 0.); }
float isTapped() { return step(0., uTap); }
float easeOut(float x) { x = clamp(x, 0., 1.); return 1. - pow(1. - x, 3.); }
float sq(float x) { return x * x; }
vec2 middle() { return vec2(uSize.x * .5, (uNameBox.y + uNameBox.w) * .5); }
float leave(float from, float to) { return 1. - smoothstep(from, to, tapped()) * isTapped(); }
