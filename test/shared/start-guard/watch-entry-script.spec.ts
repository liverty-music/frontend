import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { watchEntryScript } from '../../../shared/start-guard/watch-entry-script'

// The guard's listeners, driven with the events a browser sends. A real failure
// of an entry script is tested on a build in
// e2e/prod-build/missing-entry-script.
describe('watchEntryScript', () => {
	const report = vi.fn().mockResolvedValue(true)
	let listeners: AbortController

	beforeEach(() => {
		report.mockClear()
		listeners = new AbortController()
		watchEntryScript(report, listeners.signal)
	})

	afterEach(() => {
		listeners.abort()
		document.head.replaceChildren()
		document.body.replaceChildren()
		sessionStorage.clear()
	})

	const SRC = '/assets/index-abc123.js'
	const screen = () => document.querySelector('.startup-error')

	function script(type = 'module', src = SRC): HTMLScriptElement {
		const element = document.createElement('script')
		element.type = type
		element.setAttribute('src', src)
		// Outside the document, a script with a `src` is not fetched; the guard
		// listens on the window and the document, so the event is sent from
		// inside them.
		const host = document.createElement('div')
		host.append(element)
		document.body.append(host)
		return element
	}

	/** The reload this minute was spent. */
	function reloadedJustNow(): void {
		sessionStorage.setItem('preload-reload-time', String(Date.now()))
	}

	const failToLoad = (type?: string) =>
		script(type).dispatchEvent(new Event('error'))

	/** What a browser does with a script that throws: report, then `load`. */
	function runAndThrow(error: unknown, filename = SRC): void {
		window.dispatchEvent(
			new ErrorEvent('error', {
				error,
				filename: new URL(filename, location.href).href,
			}),
		)
		script().dispatchEvent(new Event('load'))
	}

	it('remembers its reload, and shows nothing for it', () => {
		const before = Date.now()

		failToLoad()

		expect(
			Number(sessionStorage.getItem('preload-reload-time')),
		).toBeGreaterThanOrEqual(before)
		expect(screen()).toBeNull()
		expect(report).not.toHaveBeenCalled()
	})

	it('shows the screen and reports the file when a reload has not helped', () => {
		reloadedJustNow()

		failToLoad()

		expect(screen()?.textContent).toContain(
			'index-abc123.js: could not be loaded',
		)
		expect(report).toHaveBeenCalledOnce()
		const [error, about] = report.mock.calls[0]
		expect(error).toMatchObject({
			name: 'StartupError',
			message: 'index-abc123.js: could not be loaded',
			stack: '',
		})
		expect(about).toEqual({ error_source: 'entry_script_error' })
	})

	it('leaves the scripts of other services alone', () => {
		reloadedJustNow()

		failToLoad('text/javascript')

		expect(screen()).toBeNull()
		expect(report).not.toHaveBeenCalled()
	})

	it('shows the screen with the type of what the script threw, with no reload', () => {
		const error = new TypeError('no such feature')

		runAndThrow(error)

		expect(screen()?.textContent).toContain('TypeError')
		expect(report).toHaveBeenCalledWith(error, {
			error_source: 'entry_script_error',
		})
		expect(sessionStorage.getItem('preload-reload-time')).toBeNull()
	})

	// WebKit: no `load` event for a script it cannot parse.
	it('shows the screen at DOMContentLoaded when no load event follows the error', () => {
		const error = new SyntaxError('Unexpected token')
		window.dispatchEvent(
			new ErrorEvent('error', {
				error,
				filename: new URL(SRC, location.href).href,
			}),
		)
		expect(screen()).toBeNull()

		document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }))

		expect(screen()?.textContent).toContain('SyntaxError')
		expect(report).toHaveBeenCalledOnce()
	})

	// WebKit names no file for an import that is not exported.
	it("takes a SyntaxError that names no file as the entry script's", () => {
		window.dispatchEvent(
			new ErrorEvent('error', { error: new SyntaxError('no such binding') }),
		)
		script().dispatchEvent(new Event('load'))

		expect(screen()?.textContent).toContain('SyntaxError')
	})

	it("leaves an error of the page's classic scripts alone", () => {
		script('text/javascript', '/assets/config-prefetch-1.js')

		runAndThrow(new TypeError('boom'), '/assets/config-prefetch-1.js')

		expect(screen()).toBeNull()
		expect(report).not.toHaveBeenCalled()
	})

	it('ignores an error from a file that is not of the build', () => {
		runAndThrow(new Error('extension'), 'chrome-extension://x/content.js')

		expect(screen()).toBeNull()
		expect(report).not.toHaveBeenCalled()
	})

	it('leaves errors after the entry script has run to the app', () => {
		const entry = script()
		entry.dispatchEvent(new Event('load'))

		runAndThrow(new Error('later'))
		document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }))

		expect(screen()).toBeNull()
		expect(report).not.toHaveBeenCalled()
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
})
