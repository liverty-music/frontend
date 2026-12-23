import { bindable, INode, resolve } from 'aurelia'

import type { Nearness } from '../ticket-view'

/** Dispatched when the fan taps the label of the day of the event. */
export const CHEER = 'cheer'

/**
 * Whether the card's loops run: `off` stands still, `paused` holds them while
 * the card is off the screen.
 */
export type StageMotion = 'off' | 'running' | 'paused'

/** Heights and head starts of the drawn crowd, varied so it jumps unevenly. */
const CROWD = Array.from({ length: 22 }, (_, i) => ({
	height: `${22 + ((i * 13) % 26)}px`,
	delay: `-${(((i * 7) % 10) / 18).toFixed(2)}s`,
}))

/**
 * The head of an event's card: its cover image under stage lights and a crowd
 * drawn by the app, with the performing artists and the title over them, how
 * near the event is, and the 入場済 stamp once the fan has been. Without a
 * cover, or when it cannot be loaded, the lights and the crowd stand alone.
 */
export class TicketStage {
	/** The Series' large cover image, or ''. */
	@bindable public coverUrl = ''
	@bindable public artist = ''
	/** The event's title, or '' when its details could not be read. */
	@bindable public title = ''
	/** The id of the title's heading, which names the card. */
	@bindable public headingId = ''
	@bindable public nearness: Nearness = { kind: 'none' }
	@bindable public motion: StageMotion = 'off'

	public readonly crowd = CROWD
	public coverFailed = false

	private readonly host = resolve(INode) as HTMLElement

	public coverUrlChanged(): void {
		this.coverFailed = false
	}

	public cheer(): void {
		this.host.dispatchEvent(new CustomEvent(CHEER, { bubbles: true }))
	}
}
