import type { IHydratedController } from '@aurelia/runtime-html'
import { bindable, INode, resolve } from 'aurelia'

import { fadeOutInPlace } from '../../failure/fade-out-in-place'

export class StatePlaceholder {
	private readonly host = resolve(INode) as HTMLElement

	@bindable public icon = ''
	/**
	 * Loading/skeleton variant: renders layout-preserving skeleton bars instead
	 * of the icon + slotted message, so a pending region shows a content-shaped
	 * placeholder rather than bare "loading" text. `rows` controls how many bars.
	 */
	@bindable public loading = false
	@bindable public rows: number | string = 3
	/**
	 * The shape of each placeholder row, which takes the room of what loads:
	 * `text` lines (the default), a list `item` or a `card`. A screen picks the
	 * shape of its content so the layout does not move when the content arrives.
	 */
	@bindable public variant: 'text' | 'item' | 'card' = 'text'
	/**
	 * What the pending region is called to a screen reader (the screen's own
	 * loading text). Empty takes the catalog's common loading text.
	 */
	@bindable public label = ''

	// Pure computed: Aurelia memoizes it against its only dependency (`rows`) and
	// re-evaluates solely when `rows` changes, so there is no per-tick churn — a
	// getter with side effects (caching into a field) is what Aurelia's computed
	// observer forbids (AUR0227). `rows` may arrive as a string attribute, so
	// coerce and guard NaN / non-positive down to a single row.
	public get rowList(): number[] {
		const n = Math.max(1, Math.floor(Number(this.rows)) || 1)
		return Array.from({ length: n }, (_, i) => i)
	}

	/**
	 * A skeleton gives way to a page error by fading out first (ui-primitives
	 * "A page error comes and goes by fading"); content fades in over its place
	 * at once. The page error may stand deeper than the skeleton, in the list
	 * the content would fill. Which of them comes is known only once this turn's other
	 * bindings have run.
	 */
	public detaching(
		initiator: IHydratedController,
		parent: IHydratedController | null,
	): Promise<void> | void {
		if (this.loading && initiator === parent) return this.giveWay()
	}

	private async giveWay(): Promise<void> {
		const before = this.host.getBoundingClientRect()
		await Promise.resolve()
		if (this.host.parentElement?.querySelector('page-error')) {
			await fadeOutInPlace(this.host, before)
		}
	}
}
