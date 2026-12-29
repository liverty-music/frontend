import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { StartupError } from '../../../shared/config/startup-error'
import { showStartupError } from '../../../shared/ui/startup-error/startup-error'
import {
	loadPreloadReloadTime,
	savePreloadReloadTime,
} from '../../../src/adapter/storage/preload-reload-storage'

// `public/start-guard.js` runs when the app's build could not be loaded, so it
// repeats the app's error screen and its record of the last reload. A real
// failure of an entry script is tested in e2e/prod-build/missing-entry-script.
describe('start-guard.js', () => {
	beforeAll(() => {
		const code = readFileSync(
			join(process.cwd(), 'public/start-guard.js'),
			'utf8',
		)
		new Function(code)()
	})

	afterEach(() => {
		document.head.replaceChildren()
		document.body.replaceChildren()
		sessionStorage.clear()
	})

	function failToLoad(type: string): void {
		const script = document.createElement('script')
		script.type = type
		script.setAttribute('src', '/assets/index-abc123.js')
		// Outside the document, a script with a `src` is not fetched; the guard
		// listens on the window, so the event is sent from inside it.
		const host = document.createElement('div')
		host.append(script)
		document.body.append(host)
		script.dispatchEvent(new Event('error'))
	}

	it("shows the app's own error screen when a reload has not helped", () => {
		savePreloadReloadTime(Date.now())

		failToLoad('module')

		const shown = document.body.innerHTML
		showStartupError(
			new StartupError('', 'index-abc123.js: could not be loaded'),
		)
		// Only a development build of the app adds the details.
		document.querySelector('.startup-error pre')?.remove()
		expect(shown).toBe(document.body.innerHTML)
	})

	it("remembers its reload where the app's own reload looks", () => {
		const before = Date.now()

		failToLoad('module')

		expect(loadPreloadReloadTime()).toBeGreaterThanOrEqual(before)
		expect(document.querySelector('.startup-error')).toBeNull()
	})

	it('leaves the scripts of other services alone', () => {
		savePreloadReloadTime(Date.now())

		failToLoad('text/javascript')

		expect(document.querySelector('.startup-error')).toBeNull()
	})

	it.each(['index', 'admin', 'organizer', 'reception'])(
		'runs in %s.html before any stylesheet and the entry script',
		(page) => {
			const html = readFileSync(join(process.cwd(), `${page}.html`), 'utf8')
			const first = /<script[^>]*src=|<link[^>]*rel="stylesheet"/.exec(html)
			expect(html.slice(first?.index)).toMatch(
				/^<script src="\/start-guard\.js">/,
			)
		},
	)

	// The pages of the release before keep-every-release-loadable name the script
	// at the root; goes with that copy (the change's tasks.md 2.7a).
	it.each(['admin', 'organizer'])('is at the root of the %s image', (app) => {
		const dockerfile = readFileSync(
			join(process.cwd(), `Dockerfile.${app}`),
			'utf8',
		)
		expect(dockerfile).toContain(
			`cp /app/dist/start-guard.js /${app}-srv/start-guard.js`,
		)
	})
})
