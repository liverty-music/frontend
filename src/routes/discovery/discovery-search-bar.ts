import { I18N } from '@aurelia/i18n'
import { bindable, INode, resolve, watch } from 'aurelia'
import type { GenreFilterController } from './genre-filter-controller'
import type { SearchController } from './search-controller'

/**
 * Discovery's search bar and the genre chips under it. The query lives on
 * the route's search controller, which this bar edits; the genre state lives
 * on the route's genre controller. The bar's trailing slot holds one
 * control: Clear while there is a query, Reset otherwise. The chips open
 * while focus is within the bar and the chips and the query is empty.
 * The route hears `search-clear`, `bubbles-reset` and `genre-select` (with
 * the tag).
 */
export class DiscoverySearchBar {
	public readonly i18n = resolve(I18N)
	private readonly host = resolve(INode) as HTMLElement

	/** The route's search state; the bar binds its query. */
	@bindable public search?: SearchController

	/** The route's genre state: the tags, the active one, and loading. */
	@bindable public genre?: GenreFilterController

	/** Focus is on the bar or on a chip. */
	public focusWithin = false

	public input?: HTMLInputElement
	public chips?: HTMLElement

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

	public onFocusIn(): void {
		this.focusWithin = true
	}

	/** Focus left the group, unless it moved to another control inside it. */
	public onFocusOut(event: FocusEvent): void {
		const next = event.relatedTarget
		const group = event.currentTarget as HTMLElement
		if (next instanceof Node && group.contains(next)) return
		this.focusWithin = false
	}

	/**
	 * A tap on a chip, Clear or Reset leaves the focus where it is. Safari does
	 * not focus a button on a tap, so without this the input would lose the
	 * focus, and the chips close, before the click arrives.
	 */
	public keepFocus(event: PointerEvent): boolean {
		event.preventDefault()
		return true
	}

	@watch((vm: DiscoverySearchBar) => vm.focusWithin && !vm.search?.searchQuery)
	protected chipsOpenChanged(open: boolean): void {
		const chips = this.chips
		if (!chips?.isConnected) return
		if (open === chips.matches(':popover-open')) return
		if (open) chips.showPopover()
		else chips.hidePopover()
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

	/** Choosing a chip closes the chips: the bubbles of the genre are next. */
	public select(tag: string): void {
		this.host.dispatchEvent(
			new CustomEvent('genre-select', { bubbles: true, detail: tag }),
		)
		this.leave()
	}

	/** Takes the focus off the bar or the chip that holds it. */
	private leave(): void {
		const active = this.host.ownerDocument.activeElement
		if (active instanceof HTMLElement && this.host.contains(active)) {
			active.blur()
		}
	}
}
