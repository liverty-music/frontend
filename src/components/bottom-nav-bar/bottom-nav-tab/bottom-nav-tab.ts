import type { INavigationRoute } from '@aurelia/router'
import { bindable } from 'aurelia'

/**
 * One tab of the bottom navigation bar: a link to a shell route with its
 * icon above its label; the selected tab shows the icon's filled form, the
 * svg-icon named `<icon>-filled`. The bar decides which tab is selected and
 * handles the tap (it listens on this element in the capture phase).
 */
export class BottomNavTab {
	@bindable public tab!: INavigationRoute
	@bindable public active = false
	/** The fan tapped this tab: its icon hops once when the tab is selected. */
	@bindable public justSelected = false

	public get iconName(): string {
		const { icon } = this.tab.data as { icon: string }
		return this.active ? `${icon}-filled` : icon
	}
}
