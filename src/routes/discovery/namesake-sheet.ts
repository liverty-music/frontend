import { I18N } from '@aurelia/i18n'
import { resolve } from 'aurelia'

import type { CatalogArtist } from '../../entities/catalog-artist'
import { normalizeToSupportedLanguage } from '../../util/change-locale'

/**
 * The sheet that asks which of an Ambiguous artist's recorded namesakes a fan
 * means when they follow it from Discovery's search results. One row per
 * namesake, in the recorded order: its Japanese name (its name when it has
 * none) and, on a second line cut to fit, its description (its catalog note
 * when it has none), its country and the year its activity began.
 */
export class NamesakeSheet {
	public isOpen = false
	public heading = ''
	public namesakes: readonly CatalogArtist[] = []

	private readonly i18n = resolve(I18N)
	private settle: ((choice: CatalogArtist | null) => void) | null = null
	/**
	 * Settles once the sheet has finished closing (`sheet-hidden`); null
	 * while it is not closing. The bottom sheet ignores an open while its
	 * close is still scrolling, so a new question waits for it.
	 */
	private closing: Promise<void> | null = null
	private markHidden: (() => void) | null = null

	/**
	 * Opens the sheet for the artist of the given name and resolves with the
	 * namesake the fan chooses, or null when they cancel or close it. A new
	 * question answers the one still open with null.
	 */
	public async ask(
		name: string,
		namesakes: readonly CatalogArtist[],
	): Promise<CatalogArtist | null> {
		this.finish(null)
		const answer = new Promise<CatalogArtist | null>((resolve) => {
			this.settle = resolve
		})
		const settle = this.settle
		if (this.isOpen) this.close()
		if (this.closing) await this.closing
		// Answered meanwhile: a newer question took its place.
		if (this.settle !== settle) return answer
		this.heading = this.i18n.tr('discovery.namesakes.title', { name })
		this.namesakes = namesakes
		this.isOpen = true
		return answer
	}

	public choose(namesake: CatalogArtist): void {
		this.close()
		this.finish(namesake)
	}

	public cancel(): void {
		this.close()
		this.finish(null)
	}

	/**
	 * The fan dismissed the sheet (swipe, tap outside, Escape). A dismissal
	 * arrives with the sheet still open; one that arrives after this class
	 * closed it (a choice, a cancel, or a new question) answers nothing: the
	 * question it belonged to is already settled, and the open one is another.
	 */
	public onSheetClosed(): void {
		if (!this.isOpen) return
		this.close()
		this.finish(null)
	}

	/** The sheet has finished closing: a next question may open it. */
	public onSheetHidden(): void {
		const markHidden = this.markHidden
		this.markHidden = null
		this.closing = null
		markHidden?.()
	}

	public detaching(): void {
		this.finish(null)
		this.onSheetHidden()
	}

	private close(): void {
		if (!this.isOpen) return
		// Before the sheet is told to close: with reduced motion it finishes
		// closing, and says so, within the assignment below.
		this.closing = new Promise((resolve) => {
			this.markHidden = resolve
		})
		this.isOpen = false
	}

	public label(namesake: CatalogArtist): string {
		return namesake.localName ?? namesake.name
	}

	public supporting(namesake: CatalogArtist): string {
		const parts = [
			namesake.description ?? namesake.disambiguation,
			this.countryName(namesake.country),
			namesake.beginYear === undefined
				? undefined
				: this.i18n.tr('discovery.namesakes.since', {
						year: namesake.beginYear,
					}),
		]
		return parts.filter((part) => part).join(' ・ ')
	}

	private countryName(code: string | undefined): string | undefined {
		if (!code) return undefined
		const language = normalizeToSupportedLanguage(this.i18n.getLocale())
		try {
			return new Intl.DisplayNames([language], { type: 'region' }).of(code)
		} catch {
			return undefined
		}
	}

	private finish(choice: CatalogArtist | null): void {
		const settle = this.settle
		this.settle = null
		settle?.(choice)
	}
}
