import { bindable } from 'aurelia'

/**
 * The page error: a screen whose content failed to load shows this in its
 * place. The caller translates the heading and message from the catalog. It
 * never shows the error's own text: that is written for developers and stays
 * in the caller's console log.
 */
export class PageError {
	@bindable public heading = ''
	@bindable public message = ''
	@bindable public retryAction: (() => void) | undefined

	public retry(): void {
		this.retryAction?.()
	}
}
