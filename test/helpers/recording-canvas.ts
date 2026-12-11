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
}

export function recordingCanvas(): {
	ctx: CanvasRenderingContext2D
	written: Written[]
} {
	const written: Written[] = []
	const state: Record<string, unknown> = { font: '10px sans-serif' }
	const size = () => Number(/([\d.]+)px/.exec(String(state.font))?.[1] ?? 10)
	const write = (text: string, x: number, y: number) => {
		written.push({ text, x, y, px: size(), font: String(state.font) })
	}
	const ctx = new Proxy(state, {
		get(target, key: string) {
			if (key in target) return target[key]
			if (key === 'fillText' || key === 'strokeText') return write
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
