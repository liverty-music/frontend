import { I18N } from '@aurelia/i18n'
import { bindable, INode, resolve } from 'aurelia'

import type { SearchController } from './search-controller'

/**
 * Discovery's search bar. The query lives on the route's search controller,
 * which this bar edits. The bar's trailing slot holds one control: Clear
 * while there is a query, Reset otherwise. The route hears `search-clear` and
 * `bubbles-reset`.
 */
export class DiscoverySearchBar {
	public readonly i18n = resolve(I18N)
	private readonly host = resolve(INode) as HTMLElement

	/** The route's search state; the bar binds its query. */
	@bindable public search?: SearchController

	/** A reset is loading the top artists; Reset waits for it. */
	@bindable public resetting = false

	public input?: HTMLInputElement

	/**
	 * Enter (the keyboard's search key) searches at once. The Enter that
	 * confirms an input method conversion is the input method's: browsers mark
	 * it `isComposing`, and Safari sends it after the composition ends with
	 * key code 229.
	 */
	public onKeydown(event: KeyboardEvent): boolean {
		if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
			this.search?.searchNow()
		}
		return true
	}

	/**
	 * A tap on Clear or Reset leaves the focus where it is. Safari does not
	 * focus a button on a tap, so without this the input would lose the focus
	 * before the click arrives.
	 */
	public keepFocus(event: PointerEvent): boolean {
		event.preventDefault()
		return true
	}

	/** The query is cleared and the fan keeps typing in the input. */
	public clear(): void {
		this.host.dispatchEvent(new CustomEvent('search-clear', { bubbles: true }))
		this.input?.focus()
	}

	public reset(): void {
		this.host.dispatchEvent(new CustomEvent('bubbles-reset', { bubbles: true }))
		this.leave()
	}

	/** Takes the focus off the bar. */
	private leave(): void {
		const active = this.host.ownerDocument.activeElement
		if (active instanceof HTMLElement && this.host.contains(active)) {
			active.blur()
		}
	}
}
