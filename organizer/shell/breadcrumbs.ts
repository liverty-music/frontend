import { IRouterEvents } from '@aurelia/router'
import { DI, resolve } from 'aurelia'

import type { CivilDate } from '../i18n/format'

/**
 * One part of a breadcrumb: a parent page (with `href`) or the current page.
 * Its text is a catalog key, a calendar day at the Venue, or a name as entered (a concert
 * title), so a language switch updates the trail too.
 */
export interface Crumb {
	labelKey?: string
	day?: CivilDate
	label?: string
	href?: string
}

/**
 * The breadcrumb of the screen on show. A screen below a destination sets its
 * trail (its parents up to the destination, then itself) once it knows their
 * names; the shell's breadcrumb renders it. A navigation whose screen sets no
 * trail clears the previous one, so a destination screen shows none.
 */
export class Breadcrumbs {
	public trail: Crumb[] = []
	private navigation = 0
	private setIn = -1

	public constructor() {
		const events = resolve(IRouterEvents)
		events.subscribe('au:router:navigation-start', () => {
			this.navigation++
		})
		events.subscribe('au:router:navigation-end', () => {
			if (this.setIn !== this.navigation) this.trail = []
		})
	}

	/** Sets the trail of the screen being shown: parents first, itself last. */
	public set(trail: Crumb[]): void {
		this.trail = trail
		this.setIn = this.navigation
	}

	/** The nearest parent with a link: the back arrow of a compact window. */
	public get parent(): Crumb | undefined {
		return [...this.trail]
			.slice(0, -1)
			.reverse()
			.find((c) => c.href)
	}

	/** The page on show, the last part of the trail. */
	public get current(): Crumb | undefined {
		return this.trail.at(-1)
	}
}

export const IBreadcrumbs = DI.createInterface<IBreadcrumbs>(
	'IBreadcrumbs',
	(x) => x.singleton(Breadcrumbs),
)
export interface IBreadcrumbs extends Breadcrumbs {}
