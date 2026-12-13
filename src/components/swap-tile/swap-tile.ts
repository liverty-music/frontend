import { bindable } from 'aurelia'

/** The views a swap tile switches between: Discovery's two, or My Artists'. */
export type SwapView = 'artists' | 'concerts' | 'list' | 'tier'

/**
 * The tile that swaps a screen's two views (Discovery, My Artists). Its icon
 * draws two arrows in a loop with the glyph of the view on screen large over
 * them and the glyph of the other view as a small corner badge. It shows no
 * text; its accessible name names the view a tap leads to. The caller owns the
 * view and its name, and decides what a tap does (`onSwap`).
 */
export class SwapTile {
	/** The view on screen. */
	@bindable public view: SwapView = 'artists'

	/** The i18n key of the accessible name: the view a tap leads to. */
	@bindable public labelKey = ''

	@bindable public testId = ''

	/** Invoked on a tap; the caller switches the view. */
	@bindable public onSwap?: () => void

	/**
	 * Half turns the arrows have made, accumulated so they always turn the same
	 * way (a toggle between two angles would turn back on every other tap).
	 * Multiplied by 180deg in the stylesheet.
	 */
	public ringTurn = 0

	public viewChanged(next: SwapView, previous: SwapView): void {
		if (next !== previous) this.ringTurn += 1
	}

	public swap(): void {
		this.onSwap?.()
	}
}
