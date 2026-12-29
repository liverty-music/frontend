import { StartupError } from '../config/startup-error'
import type { SendErrorReport } from '../error-report/error-report'
import { reloadForMissingFiles } from '../pwa/reload-for-missing-files'
import { showStartupError } from '../ui/startup-error/startup-error'

/** The entry script is the only module script an app's page names. */
function isModuleScript(
	target: EventTarget | null,
): target is HTMLScriptElement {
	return target instanceof HTMLScriptElement && target.type === 'module'
}

/** Whether the address is of a file of the build. */
function isBuiltFile(address: string): boolean {
	try {
		return new URL(address, location.href).pathname.startsWith('/assets/')
	} catch {
		return false
	}
}

/**
 * Whether an error the window reports can be what stopped the entry script: it
 * is from a file of the build that is not a classic script of the page. WebKit
 * names no file for an import that the other module does not export.
 */
function isOfEntryScript({ filename, error }: ErrorEvent): boolean {
	if (filename === '') return error instanceof SyntaxError
	return (
		isBuiltFile(filename) &&
		!Array.from(document.scripts).some(
			(script) => script.type !== 'module' && script.src === filename,
		)
	)
}

/**
 * Shows the startup error screen, and reports, when the entry script fails:
 * it cannot be loaded, or it throws while it runs or cannot be parsed. It
 * cannot do either itself. `signal` removes the listeners.
 */
export function watchEntryScript(
	report: SendErrorReport,
	signal?: AbortSignal,
): void {
	function fail(error: unknown): void {
		const show = (): void => {
			showStartupError(error)
			void report(error, { error_source: 'entry_script_error' })
		}
		// The script can fail before the parser has reached the body's end.
		if (document.readyState === 'loading') {
			addEventListener('DOMContentLoaded', show, { once: true })
		} else {
			show()
		}
	}

	// A file that cannot be loaded. An element's `error` event does not bubble,
	// so it is caught on its way down; the entry script gets it for a file it
	// imports statically too. The page is loaded again once first (OpenSpec
	// `global/app-shell`, "A script needed to start fails once").
	addEventListener(
		'error',
		(event) => {
			const script = event.target
			if (!isModuleScript(script)) return
			if (reloadForMissingFiles()) return
			const file = new URL(script.src).pathname.split('/').pop()
			const message = `${file}: could not be loaded`
			const error = new StartupError(message, message)
			// Its stack would be the guard's, which is the same in every release:
			// PostHog would file them all in one issue (design D7).
			error.stack = ''
			fail(error)
		},
		{ capture: true, signal },
	)

	// A script that throws, or that the browser cannot parse, fires no `error`
	// event on its element: the error is reported on the window. No reload: it
	// would throw again (design D4). The element's `load` event follows, but not
	// in WebKit for a script it cannot parse; `DOMContentLoaded` comes after
	// every module script has run or failed, so it is the latest sign. Once the
	// entry script has run, errors belong to the running app.
	const ran = new AbortController()
	const untilRan = signal ? AbortSignal.any([signal, ran.signal]) : ran.signal
	let thrown: ErrorEvent | undefined
	addEventListener(
		'error',
		(event) => {
			if (event instanceof ErrorEvent && isOfEntryScript(event)) thrown = event
		},
		{ signal: untilRan },
	)
	function settle(): void {
		ran.abort()
		if (thrown) fail(thrown.error ?? thrown.message)
	}
	// A `load` event never reaches the window.
	document.addEventListener(
		'load',
		(event) => {
			const script = event.target
			if (isModuleScript(script) && isBuiltFile(script.src)) settle()
		},
		{ capture: true, signal: untilRan },
	)
	document.addEventListener(
		'DOMContentLoaded',
		() => {
			if (thrown) settle()
		},
		{ signal: untilRan },
	)
}
