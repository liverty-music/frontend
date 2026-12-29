import { I18N, Signals } from '@aurelia/i18n'
import { resolve, valueConverter } from 'aurelia'

export type DateStyle = 'short' | 'long' | 'day-heading' | 'month' | 'relative'

/** A date with no time, such as an Event's date key `2026-09-15`. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

const STYLES: Record<
	Exclude<DateStyle, 'relative'>,
	(locale: string) => Intl.DateTimeFormatOptions
> = {
	short: () => ({ month: 'numeric', day: 'numeric' }),
	long: () => ({
		year: 'numeric',
		month: 'long',
		day: 'numeric',
		weekday: 'short',
	}),
	// The heading of one date of Timetable: `9月15日(火)` / `Tue, Sep 15`.
	'day-heading': (locale) => ({
		month: locale.startsWith('ja') ? 'long' : 'short',
		day: 'numeric',
		weekday: 'short',
	}),
	// The month separator of Timetable: `2026年9月` / `September 2026`.
	month: () => ({ year: 'numeric', month: 'long' }),
}

@valueConverter('date')
export class DateValueConverter {
	private readonly i18n = resolve(I18N)

	/** Format again when the language changes, as `t` does. */
	public readonly signals = [Signals.I18N_SIGNAL]

	toView(
		value: string | Date | undefined | null,
		format: DateStyle = 'short',
	): string {
		if (!value) return ''

		// A date with no time is that calendar date wherever the viewer is, not
		// midnight UTC.
		const date =
			value instanceof Date
				? value
				: new Date(DATE_ONLY.test(value) ? `${value}T00:00` : value)
		if (Number.isNaN(date.getTime())) return ''

		const locale = this.i18n.getLocale()

		if (format === 'relative') {
			return this.toRelative(date, locale)
		}

		return new Intl.DateTimeFormat(locale, STYLES[format](locale)).format(date)
	}

	private toRelative(date: Date, locale: string): string {
		const now = new Date()
		const diffMs = date.getTime() - now.getTime()
		const absDiffMs = Math.abs(diffMs)

		const minutes = Math.floor(absDiffMs / 60_000)
		const hours = Math.floor(absDiffMs / 3_600_000)
		const days = Math.floor(absDiffMs / 86_400_000)

		const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
		const sign = diffMs >= 0 ? 1 : -1

		if (days > 0) return rtf.format(sign * days, 'day')
		if (hours > 0) return rtf.format(sign * hours, 'hour')
		if (minutes > 0) return rtf.format(sign * minutes, 'minute')
		return rtf.format(0, 'second')
	}
}
