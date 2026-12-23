/** The curves the opening films move on. `x` runs from 0 to 1. */

export const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** How far `t` is into the span that starts at `start`, from 0 to 1. */
export const progress = (t: number, start: number, duration: number): number =>
	clamp01((t - start) / duration)

export const mix = (a: number, b: number, k: number): number => a + (b - a) * k

/** Fast at first, then settles. */
export const settle = (x: number): number =>
	x >= 1 ? 1 : 1 - 2 ** (-10 * x) * (1 - x)

/** Slow at first, then falls. */
export const fall = (x: number): number => x * x * x

export const easeInOut = (x: number): number =>
	x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2

/** Overshoots, then comes back. */
export const overshoot = (x: number): number => {
	const c = 1.9
	return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
}

/** The tremble that follows a hit at `start`. */
export const tremble = (
	t: number,
	start: number,
	frequency = 22,
	decay = 9,
): number =>
	t < start
		? 0
		: Math.sin((t - start) * frequency) * Math.exp(-(t - start) * decay)

/** A triangle around `centre` that reaches 0 at `width` from it. */
export const pulse = (x: number, centre: number, width: number): number =>
	Math.max(0, 1 - Math.abs(x - centre) / width)

/** The value at `t` on the way through `[time, value]` pairs. */
export const keyframes = (
	t: number,
	frames: readonly (readonly [time: number, value: number])[],
): number => {
	if (t <= frames[0][0]) return frames[0][1]
	for (let i = 1; i < frames.length; i++) {
		const [from, a] = frames[i - 1]
		const [to, b] = frames[i]
		if (t < to) return mix(a, b, easeInOut(progress(t, from, to - from)))
	}
	return frames[frames.length - 1][1]
}
