/**
 * Watches a release roll out: loads each app's page, and every file it names,
 * again and again until the servers answer with the new release, and collects
 * every answer a browser could not use (OpenSpec change
 * keep-every-release-loadable, design D7). During a rollout the servers of two
 * releases answer side by side, so a page of one asks the other for its files.
 */

export type App = {
	/** The app's address, without a trailing slash. */
	url: string
	/** The entry script of the release, as `assets/index-<hash>.js`. */
	entry: string
}

export type Options = {
	/** Rounds in a row that must serve the new release before it counts. */
	settled: number
	/** Between two rounds. */
	pauseMs: number
	timeoutMs: number
	log?: (line: string) => void
}

export type Report = {
	/** Whether every app's page named its release `settled` rounds in a row. */
	rolledOut: boolean
	pages: number
	files: number
	/** What could not be used, and how often. */
	failures: Map<string, number>
}

/** The files of its own origin a page names, scripts and stylesheets first. */
export function namedFiles(html: string): string[] {
	const paths = [
		...html.matchAll(/\s(?:src|href)="(\/(?!\/)[^"?#]*\.[a-z0-9]+)"/g),
	].map((match) => match[1])
	return [...new Set(paths)]
}

/** A part of the `Content-Type` a file the browser runs or applies needs. */
function typeOf(path: string): string | undefined {
	if (path.endsWith('.js')) return 'javascript'
	if (path.endsWith('.css')) return 'text/css'
	return undefined
}

export async function watchRollout(
	apps: readonly App[],
	{ settled, pauseMs, timeoutMs, log = () => {} }: Options,
): Promise<Report> {
	const report: Report = {
		rolledOut: false,
		pages: 0,
		files: 0,
		failures: new Map(),
	}
	const fail = (what: string) => {
		if (!report.failures.has(what)) log(what)
		report.failures.set(what, (report.failures.get(what) ?? 0) + 1)
	}
	const run = Date.now().toString(36)
	let round = 0

	/** Loads `url` past the edge cache, or records why it cannot be used. */
	async function load(url: string, type?: string): Promise<string | undefined> {
		try {
			// A query of its own each time: the edge cache keys on it, so a server
			// answers.
			const response = await fetch(`${url}?rollout=${run}-${round}`, {
				signal: AbortSignal.timeout(20_000),
			})
			const body = await response.text()
			const served = response.headers.get('content-type')
			if (response.status !== 200) fail(`${url} answered ${response.status}`)
			else if (type && !served?.includes(type))
				fail(`${url} served as ${served}`)
			else return body
		} catch (err) {
			fail(`${url} failed: ${err instanceof Error ? err.message : err}`)
		}
		return undefined
	}

	/** Loads one app's page and its files; true when it is the new release's. */
	async function loadApp({ url, entry }: App): Promise<boolean> {
		const page = await load(`${url}/`, 'text/html')
		if (page === undefined) return false
		report.pages++
		const files = namedFiles(page)
		if (!files.some((path) => path.startsWith('/assets/')))
			fail(`${url}/ names no built file`)
		await Promise.all(
			files.map(async (path) => {
				if ((await load(`${url}${path}`, typeOf(path))) !== undefined)
					report.files++
			}),
		)
		return files.includes(`/${entry}`)
	}

	let streak = 0
	const deadline = Date.now() + timeoutMs
	while (Date.now() < deadline) {
		round++
		const served = await Promise.all(apps.map(loadApp))
		streak = served.every(Boolean) ? streak + 1 : 0
		if (streak >= settled) {
			report.rolledOut = true
			break
		}
		await new Promise((done) => setTimeout(done, pauseMs))
	}
	return report
}
