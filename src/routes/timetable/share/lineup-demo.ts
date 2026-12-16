import { ILogger, resolve } from 'aurelia'
import { ConcertCard } from '../../../components/timetable-grid/concert-card'
import type { Concert } from '../../../entities/concert'
import type { LineupImage } from './lineup-image'

export interface LineupDemoModel {
	/** The fan's own concert the sample presses. */
	event: Concert
	/** The image that concert alone would make. */
	image: LineupImage
}

/**
 * The sample in the empty live lineup preview: the fan's next concert, a finger
 * pressing its notification button, and the poster it then appears on. It only
 * moves; nothing is pressed and nothing is saved.
 */
export class LineupDemo {
	public static readonly dependencies = [ConcertCard]

	public event!: Concert
	/** The poster's address, once it is drawn. */
	public posterUrl = ''

	private image!: LineupImage
	private gone = false
	private readonly logger = resolve(ILogger).scopeTo('LineupDemo')

	public activate(model: LineupDemoModel): void {
		this.event = model.event
		this.image = model.image
	}

	public async attached(): Promise<void> {
		this.gone = false
		try {
			const { renderPoster } = await import('./lineup-image')
			const blob = await renderPoster(this.image)
			if (!this.gone) this.posterUrl = URL.createObjectURL(blob)
		} catch (err) {
			// The words above still say what to do.
			this.logger.warn('Drawing the sample poster failed', { error: err })
		}
	}

	public detaching(): void {
		this.gone = true
		if (this.posterUrl) URL.revokeObjectURL(this.posterUrl)
		this.posterUrl = ''
	}
}
