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
	 * Opens the sheet for the artist of the given name and resolves with the
	 * namesake the fan chooses, or null when they cancel or close it. A new
	 * question answers the one still open with null.
	 */
	public ask(
		name: string,
		namesakes: readonly CatalogArtist[],
	): Promise<CatalogArtist | null> {
		this.finish(null)
		this.heading = this.i18n.tr('discovery.namesakes.title', { name })
		this.namesakes = namesakes
		this.isOpen = true
		return new Promise((resolve) => {
			this.settle = resolve
		})
	}

	public choose(namesake: CatalogArtist): void {
		this.isOpen = false
		this.finish(namesake)
	}

	public cancel(): void {
		this.isOpen = false
		this.finish(null)
	}

	/** The fan dismissed the sheet (swipe, tap outside, Escape). */
	public onSheetClosed(): void {
		this.isOpen = false
		this.finish(null)
	}

	public detaching(): void {
		this.finish(null)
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
