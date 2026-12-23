import { DI } from 'aurelia'

import type { OpeningEvents, OpeningPlayback } from './opening-player'

/**
 * Starts the opening film on a canvas. The film's code loads only then, after
 * the screen's first render, so the first text of the page never waits for it.
 */
export interface IOpeningPlayerLoader {
	start(
		canvas: HTMLCanvasElement,
		events: OpeningEvents,
	): Promise<OpeningPlayback>
}

export const IOpeningPlayerLoader = DI.createInterface<IOpeningPlayerLoader>(
	'IOpeningPlayerLoader',
	(x) =>
		x.instance({
			start: async (canvas, events) => {
				const { startOpeningPlayer } = await import('./opening-player')
				return startOpeningPlayer(canvas, events)
			},
		}),
)
