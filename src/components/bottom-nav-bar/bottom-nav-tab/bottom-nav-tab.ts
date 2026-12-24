import { bindable } from 'aurelia'

/** A tab of the bar: the shell route it opens, its icon and its label. */
export interface NavTab {
	/** The route's id, which is the screen's name. */
	readonly id: string
	readonly path: string
	/** svg-icon's name; the selected tab shows its `<icon>-filled` form. */
	readonly icon: string
	/** i18n key of the label. */
	readonly labelKey: string
}

/**
 * One tab of the bottom navigation bar: a link to a shell route with its
 * icon above its label; the selected tab shows the icon's filled form, the
 * svg-icon named `<icon>-filled`. The bar decides which tab is selected and
 * handles the tap (it listens on this element in the capture phase).
 */
export class BottomNavTab {
	@bindable public tab!: NavTab
	@bindable public active = false
	/** The fan tapped this tab: its icon hops once when the tab is selected. */
	@bindable public justSelected = false

	public get iconName(): string {
		const { icon } = this.tab
		return this.active ? `${icon}-filled` : icon
	}
}
