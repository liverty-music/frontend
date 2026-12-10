/**
 * Pure library used by `verify-build-templates.ts`. Exposes the route →
 * marker contract and a `checkBuildTemplates(distDir)` function that
 * returns a structured result (success / failures) instead of calling
 * `process.exit()`. Splitting this out makes the assertion logic
 * unit-testable against a synthetic `dist/` directory without spawning
 * subprocesses.
 *
 * Adding a route: register it in `ROUTE_MARKERS` with a stable class
 * name or other template-derived literal from its `.html` file. The
 * literal must NOT appear in the corresponding `.ts` file (so we know
 * it survived only via template compilation).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface RouteMarker {
	readonly route: string
	readonly marker: string
}

export const ROUTE_MARKERS: readonly RouteMarker[] = [
	{ route: 'welcome', marker: 'welcome-ambient' },
	{ route: 'about', marker: 'about-title' },
	{ route: 'sign-in-callback', marker: 'callback-loading' },
	{ route: 'timetable', marker: 'timetable-empty-subtitle' },
	{ route: 'discovery', marker: 'bubble-area' },
	{ route: 'my-artists', marker: 'empty-subtitle' },
	{ route: 'not-found', marker: 'not-found-code' },
	{ route: 'settings', marker: 'settings-section-title' },
	{ route: 'tickets', marker: 'tickets-resale-terms' },
	{ route: 'order', marker: 'order-ticket-card' },
	{ route: 'concert', marker: 'event-sale-name' },
	{ route: 'checkout', marker: 'checkout-seat-type' },
	{ route: 'sign-in-help', marker: 'sign-in-help-lead' },
	{ route: 'verify-email', marker: 'verify-email-lead' },
	{ route: 'passkeys', marker: 'passkeys-lead' },
	{ route: 'passkeys-callback', marker: 'passkeys-callback-loading' },
	{ route: 'delete-account', marker: 'delete-account-lead' },
	{ route: 'notifications', marker: 'notifications-lead' },
	{ route: 'plan', marker: 'plan-usage-bar' },
]

/**
 * The Caddy `templates` placeholder in `index.html` that pulls an Event
 * page's link-preview tags from fan-api (OpenSpec change `public-concert-page`,
 * design D4). A build that minifies HTML comments away would silently drop
 * every event preview, so the built `index.html` must still carry it verbatim.
 */
export const LINK_PREVIEW_PLACEHOLDER =
	'<!--{{$preview = httpInclude (printf "/__link-preview%s" .OriginalReq.URL.Path)}}-->'

export type CheckResult =
	| { kind: 'ok'; checked: number }
	| { kind: 'missing-assets'; assetsDir: string }
	| { kind: 'failed'; failures: readonly string[] }

type ChunkLookup =
	| { kind: 'found'; path: string }
	| { kind: 'not-found' }
	| { kind: 'ambiguous'; entries: readonly string[] }

function findChunk(assetsDir: string, route: string): ChunkLookup {
	const prefix = `${route}-route-`
	const entries = readdirSync(assetsDir).filter(
		(f) => f.startsWith(prefix) && f.endsWith('.js'),
	)
	if (entries.length === 0) return { kind: 'not-found' }
	if (entries.length > 1) return { kind: 'ambiguous', entries }
	return { kind: 'found', path: join(assetsDir, entries[0]) }
}

/**
 * Inspects the built `dist/assets/` directory and returns a structured
 * result indicating whether every known route chunk contains its
 * template-derived marker.
 *
 * Pure (no process.exit, no console writes) — call sites are
 * responsible for surfacing the result.
 */
export function checkBuildTemplates(distDir: string): CheckResult {
	const assetsDir = join(distDir, 'assets')
	if (!existsSync(assetsDir)) {
		return { kind: 'missing-assets', assetsDir }
	}

	const failures: string[] = []
	for (const { route, marker } of ROUTE_MARKERS) {
		const lookup = findChunk(assetsDir, route)
		if (lookup.kind === 'not-found') {
			failures.push(`route '${route}': no chunk found in ${assetsDir}`)
			continue
		}
		if (lookup.kind === 'ambiguous') {
			// A genuine build anomaly worth surfacing as a failure (rather
			// than a silent first-match) — duplicate chunk emission
			// usually means a tree-shaking regression or two competing
			// route definitions. The CLI prints all entries so the
			// deployer can diagnose.
			failures.push(
				`route '${route}': multiple chunks emitted in ${assetsDir} (${lookup.entries.join(', ')}). Expected exactly one '<route>-route-*.js'.`,
			)
			continue
		}
		const content = readFileSync(lookup.path, 'utf-8')
		if (!content.includes(marker)) {
			failures.push(
				`route '${route}': chunk ${lookup.path} does not contain marker '${marker}'. Template stripping suspected — see OpenSpec archive \`2026-05-16-adopt-runtime-config-for-frontend\` design D10.`,
			)
		}
	}

	const indexPath = join(distDir, 'index.html')
	if (
		!existsSync(indexPath) ||
		!readFileSync(indexPath, 'utf-8').includes(LINK_PREVIEW_PLACEHOLDER)
	) {
		failures.push(
			`${indexPath} does not contain the link-preview placeholder '${LINK_PREVIEW_PLACEHOLDER}'. Event page link previews would fall back to the site defaults.`,
		)
	}

	if (failures.length > 0) return { kind: 'failed', failures }
	return { kind: 'ok', checked: ROUTE_MARKERS.length }
}
