import './startup-error.css'
import { StartupError } from '../../config/startup-error'

/**
 * Replace the page with the screen of an app that could not start: that it
 * could not, a button that reloads, and what failed. It is built with DOM
 * APIs and takes the page's own text and background colours from the app's
 * stylesheet, so it needs nothing the failed start would have set up.
 */
export function showStartupError(err: unknown): void {
	const main = document.createElement('main')
	main.className = 'startup-error'
	main.lang = 'ja'

	const heading = document.createElement('h1')
	heading.textContent = 'アプリを起動できませんでした'

	const advice = document.createElement('p')
	advice.textContent =
		'ページを再読み込みしてください。直らないときは、しばらくしてからもう一度お試しください。'

	const reload = document.createElement('button')
	reload.type = 'button'
	reload.className = 'startup-error-reload'
	reload.textContent = '再読み込み'
	reload.addEventListener('click', () => window.location.reload())

	const diagnosis = document.createElement('p')
	diagnosis.className = 'startup-error-diagnosis'
	diagnosis.textContent = diagnosisOf(err)

	main.append(heading, advice, reload, diagnosis)

	if (import.meta.env.DEV) {
		const detail = document.createElement('pre')
		detail.textContent = err instanceof Error ? err.message : String(err)
		main.append(detail)
	}

	document.body.replaceChildren(main)
}

/** The failure's category, which says nothing a user must not see. */
function diagnosisOf(err: unknown): string {
	if (err instanceof StartupError) return err.diagnosis
	return err instanceof Error ? err.name : typeof err
}
