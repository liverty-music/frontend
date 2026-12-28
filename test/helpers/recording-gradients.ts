import { paintBubbleBody } from '../../src/components/artist-bubbles/sprite-paint'

/** The colour stops of one radial gradient, in the order they were added. */
export type Stops = [offset: number, color: string][]

/**
 * A 2D context that draws nothing and records the stops of every radial
 * gradient, for the specs of the canvas painters.
 */
export function recordingGradients(): {
	ctx: CanvasRenderingContext2D
	gradients: Stops[]
} {
	const gradients: Stops[] = []
	const noop = (): void => {}
	const ctx = {
		save: noop,
		restore: noop,
		beginPath: noop,
		arc: noop,
		fill: noop,
		stroke: noop,
		moveTo: noop,
		lineTo: noop,
		fillText: noop,
		createRadialGradient: () => {
			const stops: Stops = []
			gradients.push(stops)
			return {
				addColorStop: (offset: number, color: string) => {
					stops.push([offset, color])
				},
			}
		},
		globalAlpha: 1,
	} as unknown as CanvasRenderingContext2D
	return { ctx, gradients }
}

/** The stops of the film a bubble of `hue` shows in the field. */
export function filmStops(hue: number): Stops {
	const { ctx, gradients } = recordingGradients()
	paintBubbleBody(ctx, 0, 0, 1, hue)
	return gradients[0]
}
