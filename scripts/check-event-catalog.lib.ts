/**
 * Compares the analytics events the code names with the event catalogue
 * (`docs/analytics/event-catalog.md` in the specification repository).
 *
 * One direction only: a catalogue entry merges before the code that emits the
 * event, so a listed event without a constant is expected.
 */

// The table of the events the catalogue lists runs from TABLE_HEADING to
// REMOVED_HEADING; the table after it lists the events that were removed.
const TABLE_HEADING = '## Event catalogue'
const REMOVED_HEADING = '### Removed events'

/** A table row whose first cell is a backticked event name. */
const EVENT_CELL = /^\|\s*`([^`]+)`\s*\|/

/**
 * The event names of the catalogue's table. Throws when the table cannot be
 * found, rather than reading the removed events as listed.
 */
export function listedEvents(markdown: string): Set<string> {
	const lines = markdown.split('\n').map((line) => line.trim())
	const start = lines.indexOf(TABLE_HEADING)
	const end = lines.indexOf(REMOVED_HEADING, start + 1)
	if (start === -1 || end === -1) {
		throw new Error(
			`no "${TABLE_HEADING}" heading followed by a "${REMOVED_HEADING}" heading`,
		)
	}
	const listed = new Set<string>()
	for (const line of lines.slice(start, end)) {
		const name = line.match(EVENT_CELL)?.[1]
		if (name) listed.add(name)
	}
	if (listed.size === 0) {
		throw new Error('the event catalogue table lists no event')
	}
	return listed
}

/** The constants (key and event name) the catalogue's table does not list. */
export function uncataloguedEvents(
	events: Readonly<Record<string, string>>,
	markdown: string,
): [constant: string, name: string][] {
	const listed = listedEvents(markdown)
	return Object.entries(events).filter(([, name]) => !listed.has(name))
}
