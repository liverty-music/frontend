import { I18N } from '@aurelia/i18n'
import { resolve, valueConverter } from 'aurelia'

export interface HookLine {
	text: string
	/** The line's width at a font size of 1, which sets its type size. */
	width: number
}

/** Large enough that a browser which rounds each advance to a pixel is exact. */
const MEASURED_PX = 100

let canvas: CanvasRenderingContext2D | null = null

/**
 * The width of each line in the typeface that draws it now: the brand typeface,
 * or the next of its stack while, or when, its files are not here.
 */
function measure(lines: string[]): number[] {
	canvas ??= document.createElement('canvas').getContext('2d')
	// A browser short of memory gives no context. No character of a hook is
	// wider than an em, so a line counted so is never too wide.
	if (!canvas) return lines.map((text) => [...text].length)
	const typeface = getComputedStyle(document.documentElement).getPropertyValue(
		'--md-ref-typeface-brand',
	)
	canvas.font = `400 ${MEASURED_PX}px ${typeface}`
	return lines.map(
		(text) => (canvas?.measureText(text).width ?? 0) / MEASURED_PX,
	)
}

/** Each line of a hook is set to the full measure, as on a gig poster. */
export function hookLines(hook: string): HookLine[] {
	const lines = hook.split('\n')
	const widths = measure(lines)
	return lines.map((text, i) => ({ text, width: widths[i] }))
}

@valueConverter('hookLines')
export class HookLinesValueConverter {
	/**
	 * `_fontsReady` is not read: the binding passes it so that Aurelia measures
	 * the lines again once the ticket's typefaces are here.
	 */
	public toView(hook: string, _fontsReady: boolean): HookLine[] {
		return hookLines(hook)
	}
}

/** The ticket's name: the word for a ticket and its hook read as one line. */
@valueConverter('ticketName')
export class TicketNameValueConverter {
	private readonly i18n = resolve(I18N)

	public toView(hook: string): string {
		return this.i18n.tr('quest.ticketName', {
			hook: hook.replaceAll('\n', ' '),
			interpolation: { escapeValue: false },
		})
	}
}
