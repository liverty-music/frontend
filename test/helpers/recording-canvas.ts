/**
 * A 2D context that draws nothing and remembers what was written, for specs
 * of the shared images (jsdom has no canvas). A character is measured as
 * `0.6 × font size` wide.
 */
export interface Written {
	text: string
	x: number
	y: number
	/** The font size in px. */
	px: number
	font: string
	/** Drawn as an outline (`strokeText`) and not filled (`fillText`). */
	outline: boolean
	/** The glow's blur in px at the moment of drawing; 0 when none. */
	glow: number
}

export function recordingCanvas(): {
	ctx: CanvasRenderingContext2D
	written: Written[]
} {
	const written: Written[] = []
	const state: Record<string, unknown> = { font: '10px sans-serif' }
	const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10)
	const write = (outline: boolean) => (text: string, x: number, y: number) => {
		written.push({
			text,
			x,
			y,
			px: size(),
			font: String(state.font),
			outline,
			glow: Number(state.shadowBlur ?? 0),
		})
	}
	// `save` and `restore` keep what the drawing sets, so a glow ends with it.
	const saved: Record<string, unknown>[] = []
	const ctx = new Proxy(state, {
		get(target, key: string) {
			if (key in target) return target[key]
			if (key === 'fillText') return write(false)
			if (key === 'strokeText') return write(true)
			if (key === 'save') return () => saved.push({ ...state })
			if (key === 'restore') {
				return () => {
					const before = saved.pop()
					if (!before) return
					// What the drawing set after `save` goes back to its default.
					for (const key of Object.keys(state)) delete state[key]
					Object.assign(state, before)
				}
			}
			if (key === 'measureText') {
				return (text: string) => ({ width: [...text].length * size() * 0.6 })
			}
			if (key === 'createLinearGradient') {
				return () => ({ addColorStop: () => {} })
			}
			return () => {}
		},
	}) as unknown as CanvasRenderingContext2D
	return { ctx, written }
}
