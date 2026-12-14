import { DI, observable, resolve } from 'aurelia'
import { IPromptCoordinator } from './prompt-coordinator'
import { IUserStore } from './user-store'

/** The screen the home-area prompt teaches on. */
export type HomeAreaSurface = 'timetable' | 'my-artists'

/** The shape of the spot whose meaning the home sets. */
export type HomeSpotKind = 'column' | 'row' | 'dot'

export interface HomeSpot {
	readonly element: Element
	readonly kind: HomeSpotKind
}

export const IHomeAreaPromptService =
	DI.createInterface<IHomeAreaPromptService>('IHomeAreaPromptService', (x) =>
		x.singleton(HomeAreaPromptService),
	)

export interface IHomeAreaPromptService extends HomeAreaPromptService {}

/**
 * Whether the screen being shown asks for the home area, and where on it
 * (home-area-selector "A person without a home is asked where the home
 * matters"). The router hook says which screen is shown, the `home-spot`
 * attribute says where its spot is, and the `home-area-prompt` element draws
 * the prompt over it.
 */
export class HomeAreaPromptService {
	/** The screen shown, when it needs the home area. */
	@observable public surface: HomeAreaSurface | null = null
	/** The spot on that screen, once it shows one. */
	@observable public spot: HomeSpot | null = null
	/** A guest after onboarding pressed 「あとで」 on this visit. */
	@observable public deferred = false

	private readonly userStore = resolve(IUserStore)
	private readonly prompts = resolve(IPromptCoordinator)

	/** The screen shown has no home area and asks for one. */
	public get isWanted(): boolean {
		return this.surface !== null && !this.deferred && this.userStore.needsHome
	}

	/** A screen is about to be shown; `surface` is null when it asks nothing. */
	public navigated(surface: HomeAreaSurface | null): void {
		this.surface = surface
		this.deferred = false
		// Said before the screen loads, so no guide moment or celebration of it
		// gets ahead of the prompt.
		this.prompts.isHomeAreaPromptOpen = this.isWanted
	}

	/**
	 * The screen shown turned out to have nothing the home gives a meaning to
	 * (My Artists with no follows): it asks nothing, and nothing waits for it.
	 * Ignored when another screen has been navigated to meanwhile.
	 */
	public nothingToAsk(surface: HomeAreaSurface): void {
		if (this.surface === surface) this.navigated(null)
	}

	/** Leave the home unchosen until the next screen that needs it. */
	public later(): void {
		this.deferred = true
	}

	/** The prompt has left the screen. */
	public closed(): void {
		this.prompts.isHomeAreaPromptOpen = this.isWanted
	}

	public addSpot(spot: HomeSpot): void {
		this.spot = spot
	}

	public removeSpot(element: Element): void {
		if (this.spot?.element === element) this.spot = null
	}
}
