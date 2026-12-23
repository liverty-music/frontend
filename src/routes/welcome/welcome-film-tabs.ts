import { bindable, INode, resolve } from 'aurelia'

import {
	OPENING_FILM_NAMES,
	OPENING_FILMS,
	type OpeningFilm,
} from './opening/opening-film'

/**
 * The tabs of Welcome's opening, one per film. Every activation of a tab is
 * told with a `film-tap` event carrying its film, also that of the selected
 * tab, which plays its film again; the caller changes `selected`.
 *
 * They look like Material 3 tabs and are radio buttons: an ARIA tab has a
 * panel, and the picture these change is hidden from assistive technology.
 */
export class WelcomeFilmTabs {
	private readonly host = resolve(INode) as HTMLElement

	public readonly films = OPENING_FILMS
	public readonly names = OPENING_FILM_NAMES

	/** The selected film. */
	@bindable public selected: OpeningFilm = OPENING_FILMS[0]

	/** Set by `ref` in the template. */
	public row!: HTMLElement

	/** The row gets narrower when the phone is turned or the window resized. */
	private readonly resizeObserver = new ResizeObserver(() => this.centre())

	public attached(): void {
		this.resizeObserver.observe(this.row)
	}

	public detaching(): void {
		this.resizeObserver.disconnect()
	}

	public tap(film: OpeningFilm): void {
		this.host.dispatchEvent(
			new CustomEvent('film-tap', { bubbles: true, detail: film }),
		)
	}

	protected selectedChanged(): void {
		this.centre()
	}

	/** Centres the selected tab where the tabs are wider than the row. */
	private centre(): void {
		const tab = this.row?.children[this.films.indexOf(this.selected)]
		if (!tab) return
		const rowBox = this.row.getBoundingClientRect()
		const tabBox = tab.getBoundingClientRect()
		this.row.scrollLeft +=
			tabBox.left + tabBox.width / 2 - rowBox.left - rowBox.width / 2
	}
}
