// Reports an entry script that cannot be loaded, in each of the four apps. The
// entry script cannot report that itself, so without this the page stayed blank.
//
// Loaded before the entry script and before any stylesheet, which would hold it
// back. A classic script file: the page's CSP allows same-origin scripts but
// not inline ones. It uses nothing of the app's build, so it repeats two things,
// and test/shared/ui/start-guard.spec.ts compares both with the app's own:
// - the record of the last reload, src/lib/pwa/reload-for-missing-files.ts
// - the error screen, shared/ui/startup-error/startup-error.ts (its style comes
//   from the app's stylesheet, which the page links)
;(() => {
	const RELOADED_AT = 'preload-reload-time'
	const RELOAD_AGAIN_AFTER_MS = 60_000

	/**
	 * True when the page is being loaded again: a release removes the previous
	 * release's files, and the reload gets the current ones. At most once a
	 * minute, and not while offline or when the reload cannot be remembered.
	 */
	function reload() {
		if (!navigator.onLine) return false
		try {
			const last = sessionStorage.getItem(RELOADED_AT)
			if (last !== null && Date.now() - Number(last) < RELOAD_AGAIN_AFTER_MS)
				return false
			sessionStorage.setItem(RELOADED_AT, String(Date.now()))
		} catch {
			return false
		}
		location.reload()
		return true
	}

	function add(parent, tag, properties) {
		const element = Object.assign(document.createElement(tag), properties)
		parent.append(element)
		return element
	}

	function showError(src) {
		const main = document.createElement('main')
		main.className = 'startup-error'
		main.lang = 'ja'
		add(main, 'h1', { textContent: 'アプリを起動できませんでした' })
		add(main, 'p', {
			textContent:
				'ページを再読み込みしてください。直らないときは、しばらくしてからもう一度お試しください。',
		})
		add(main, 'button', {
			type: 'button',
			className: 'startup-error-reload',
			textContent: '再読み込み',
		}).addEventListener('click', () => location.reload())
		add(main, 'p', {
			className: 'startup-error-diagnosis',
			textContent: `${new URL(src).pathname.split('/').pop()}: could not be loaded`,
		})
		document.body.replaceChildren(main)
	}

	// An element's `error` event does not bubble, so it is caught on its way
	// down. The entry script is the page's only module script; it gets the event
	// for a file it imports statically too.
	addEventListener(
		'error',
		(event) => {
			const script = event.target
			if (!(script instanceof HTMLScriptElement) || script.type !== 'module')
				return
			if (reload()) return
			// The script can fail before the parser has reached the body's end.
			if (document.readyState === 'loading')
				addEventListener('DOMContentLoaded', () => showError(script.src))
			else showError(script.src)
		},
		true,
	)
})()
