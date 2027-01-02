import { bindable, INode, resolve } from 'aurelia'

import type { AccountCause, FailureCause } from '../../failure/failure-cause'
import { ILLUSTRATIONS } from './illustrations'

/**
 * Draws the picture of a failure's cause, for the eye only: the title beside
 * it says the same. Put in by hand, as `svg-icon` does, so a screen pays for
 * the one picture it shows.
 */
export class FailureIllustration {
	@bindable public cause: FailureCause | AccountCause = 'service'

	private readonly element = resolve(INode) as HTMLElement

	public bound(): void {
		this.element.setAttribute('aria-hidden', 'true')
		this.causeChanged(this.cause)
	}

	public causeChanged(cause: FailureCause | AccountCause): void {
		const template = document.createElement('template')
		template.innerHTML = `<svg viewBox="0 0 144 112">${ILLUSTRATIONS[cause]}</svg>`
		this.element.replaceChildren(template.content)
		this.element.dataset.tone = cause.startsWith('account') ? 'account' : ''
	}
}
