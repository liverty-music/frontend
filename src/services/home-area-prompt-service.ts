import { DI, observable, resolve } from 'aurelia'

import { IPromptCoordinator } from './prompt-coordinator'
import { IUserStore } from './user-store'

export const IHomeAreaPromptService =
	DI.createInterface<IHomeAreaPromptService>('IHomeAreaPromptService', (x) =>
		x.singleton(HomeAreaPromptService),
	)

export interface IHomeAreaPromptService extends HomeAreaPromptService {}

/**
 * Whether the screen being shown asks for the home area, and where on it
 * (home-area-selector "A person without a home is asked where the home
 * matters"). The router hook says whether the screen needs one, the
 * `home-spot` attribute marks what the home gives a meaning to, and the
 * `home-area-prompt` element draws the prompt over it.
 */
export class HomeAreaPromptService {
	/** The screen shown needs the home area. */
	@observable public isNeeded = false
	/** What the screen lights, once it shows it. */
	@observable public spot: Element | null = null
	/** Counts navigations, so a late answer knows its screen is gone. */
	public visit = 0

	private readonly userStore = resolve(IUserStore)
	private readonly prompts = resolve(IPromptCoordinator)

	/** The screen shown has no home area and asks for one. */
	public get isWanted(): boolean {
		return this.isNeeded && this.userStore.needsHome
	}

	/** A screen is about to be shown. */
	public navigated(isNeeded: boolean): void {
		this.visit++
		this.isNeeded = isNeeded
		// Said before the screen loads, so no guide moment or celebration of it
		// gets ahead of the prompt.
		this.prompts.isHomeAreaPromptOpen = this.isWanted
	}

	/** The prompt has left the screen. */
	public closed(): void {
		this.prompts.isHomeAreaPromptOpen = this.isWanted
	}

	public addSpot(element: Element): void {
		this.spot = element
	}

	public removeSpot(element: Element): void {
		if (this.spot === element) this.spot = null
	}
}
