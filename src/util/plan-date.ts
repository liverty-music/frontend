/**
 * A plan date as the fan reads it, month and day in Japan time
 * (`1月7日`, `January 7`). Plan periods end at an instant; the fan app is for
 * fans in Japan, so the day is the day in JST.
 */
export function formatPlanDate(date: Date, language: string): string {
	return new Intl.DateTimeFormat(language, {
		month: 'long',
		day: 'numeric',
		timeZone: 'Asia/Tokyo',
	}).format(date)
}
