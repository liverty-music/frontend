import type { SharePreview } from './share-preview'

/**
 * The share preview sheet of a route, fetched outside the start-up code. The
 * route's template composes it:
 *
 *   <au-compose component.bind="lazyPreview.component"
 *     composition.from-view="lazyPreview.composition"></au-compose>
 *
 * au-compose hands over the composed sheet a moment after the component has
 * arrived, so `load()` resolves on the sheet, not on the fetch.
 */
export class LazySharePreview {
	public component: unknown = null
	/** The composed sheet. */
	public view?: SharePreview
	private readonly composed = Promise.withResolvers<SharePreview>()

	public set composition(composition:
		| { controller: { viewModel: unknown } }
		| undefined,) {
		const view = composition?.controller.viewModel as SharePreview | undefined
		if (!view) return
		this.view = view
		this.composed.resolve(view)
	}

	/**
	 * Fetch the sheet and wait until it is composed. Rejects when the chunk
	 * cannot be fetched (offline, or replaced by a deploy); a later call tries
	 * again.
	 */
	public async load(): Promise<SharePreview> {
		if (this.view) return this.view
		const m = await import('./share-preview')
		this.component = m.SharePreview
		return await this.composed.promise
	}
}
