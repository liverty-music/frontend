import { bindable } from 'aurelia'

import type { HomeAreaSelector } from '../home-area-selector/home-area-selector'

/**
 * The home-area selector in a bottom sheet, for a fan who chooses to change an
 * area: the Settings page and the Concerts view's area. It persists nothing;
 * {@link onHomeSelected} does.
 */
export class HomeAreaSheet {
	@bindable public onHomeSelected?: (code: string) => void | Promise<void>
	/**
	 * The translation keys of the sheet's title and of the line under it. What a
	 * choice does is the caller's, so the words for it are too.
	 */
	@bindable public titleKey = ''
	@bindable public descriptionKey = ''
	/** The currently active ISO 3166-2 code, or null. */
	@bindable public currentCode: string | null = null

	public isOpen = false
	/** The selector inside the sheet, set by the template. */
	public selector: HomeAreaSelector | undefined

	public open(): void {
		this.selector?.reset()
		this.isOpen = true
	}

	public onSheetClosed(): void {
		this.isOpen = false
		this.selector?.reset()
	}

	/**
	 * Close once the caller has handled the choice; when it rejects, the sheet
	 * stays open on it.
	 */
	public async select(code: string): Promise<void> {
		await this.onHomeSelected?.(code)
		this.isOpen = false
	}
}
