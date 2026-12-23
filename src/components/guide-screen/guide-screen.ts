import { resolve, watch } from 'aurelia'

import { type GuideMoment, IGuideService } from '../../services/guide-service'

/** The i18n key of each moment's line. */
export const GUIDE_LINE_KEYS: Record<GuideMoment, string> = {
	'discovery.follow': 'guide.discoveryFollow',
	'discovery.swap': 'guide.discoverySwap',
	'concerts.filter': 'guide.concertsFilter',
	'sheet.notify': 'guide.sheetNotify',
	'myArtists.tier': 'guide.myArtistsTier',
}

/** Targets that fill the screen: the lit border stays inside them. */
const INSIDE_TARGET: ReadonlySet<GuideMoment> = new Set(['discovery.follow'])

/**
 * The tutorial of the current guide moment (guide-moment). Rendered once by the
 * app shell. The concert sheet's moment renders its own inside the sheet, so
 * this element ignores it.
 */
export class GuideScreen {
	private readonly guide = resolve(IGuideService)

	private get moment(): GuideMoment | null {
		const id = this.guide.current
		return id === 'sheet.notify' ? null : id
	}

	/** Kept by the template as a key, so it follows a language switch. */
	public lineKey = ''
	public variant: 'around' | 'inside' = 'around'

	public binding(): void {
		this.sync()
	}

	@watch((vm: GuideScreen) => vm.moment)
	public sync(): void {
		const id = this.moment
		if (id === null) {
			this.lineKey = ''
			return
		}
		this.variant = INSIDE_TARGET.has(id) ? 'inside' : 'around'
		this.lineKey = GUIDE_LINE_KEYS[id]
	}

	/** The whole line is on the wall: a screen may show the move it asks for. */
	public shown(): void {
		// The rig keeps running while the screen fades out: a line that ends
		// after the moment has ended belongs to no moment.
		if (this.moment === null) return
		this.guide.lineShown = true
	}

	public get target(): Element | null {
		return this.guide.targetElement
	}
}
