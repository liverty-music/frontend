import { I18N } from '@aurelia/i18n'
import { resolve, valueConverter } from 'aurelia'

export interface HookLine {
	text: string
	/** The line's width in full-width characters, which sets its type size. */
	weight: number
}

/** Each line of a hook is set to the full measure, as on a gig poster. */
export function hookLines(hook: string): HookLine[] {
	return hook.split('\n').map((text) => ({
		text,
		weight: [...text].reduce((sum, c) => {
			if (/[0-9]/.test(c)) return sum + 0.9
			return sum + (/[a-zA-Z]/.test(c) ? 0.72 : 1)
		}, 0),
	}))
}

@valueConverter('hookLines')
export class HookLinesValueConverter {
	public toView(hook: string): HookLine[] {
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
