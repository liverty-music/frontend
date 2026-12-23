/**
 * Fails when `src/services/analytics-events.ts` names an analytics event that
 * the event catalogue on the specification repository's `main` does not list.
 *
 * Run via `make check-event-catalog` (a CI step; it needs the network, so it
 * is not part of `make lint`). `EVENT_CATALOG=<URL or file>` reads another
 * copy, e.g. a specification branch not yet merged.
 */

import { readFileSync } from 'node:fs'
import { env, exit } from 'node:process'

import { Events } from '../src/services/analytics-events'
import { uncataloguedEvents } from './check-event-catalog.lib'

const CATALOG_URL =
	'https://raw.githubusercontent.com/liverty-music/specification/main/docs/analytics/event-catalog.md'
const FETCH_TIMEOUT_MS = 30_000

async function read(source: string): Promise<string> {
	if (!/^https?:\/\//.test(source)) return readFileSync(source, 'utf8')
	const response = await fetch(source, {
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	})
	if (!response.ok) throw new Error(`fetch failed: HTTP ${response.status}`)
	return response.text()
}

const source = env.EVENT_CATALOG || CATALOG_URL
try {
	const missing = uncataloguedEvents(Events, await read(source))
	if (missing.length > 0) {
		console.error(
			`[check-event-catalog] FAILED: ${missing.length} event(s) of src/services/analytics-events.ts are not in the event table of ${source}:`,
		)
		for (const [constant, name] of missing) {
			console.error(`  Events.${constant} ('${name}')`)
		}
		console.error(
			'Add each to the catalogue and merge it in the specification repository first.',
		)
		exit(1)
	}
	console.log(
		`[check-event-catalog] OK: all ${Object.keys(Events).length} events are in ${source}`,
	)
} catch (err) {
	console.error(
		`[check-event-catalog] FAILED: cannot read the event catalogue from ${source}: ${err}`,
	)
	exit(1)
}
