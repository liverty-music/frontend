import { bindable, ILogger, resolve } from 'aurelia'

import {
	QUICK_SELECT_CITIES,
	REGION_GROUPS,
	type RegionGroup,
} from '../../constants/iso3166'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { IFailureSnack } from '../../failure/failure-snack'
import { IViewTransitionService } from '../../services/view-transition-service'

/**
 * A pure home-area selection UI, put in a container by its caller: the home-area
 * sheet or the home-area prompt. It emits the chosen ISO 3166-2 code via
 * {@link onHomeSelected} and owns no persistence: it does NOT call
 * `UserService.updateHome()`, write to localStorage, or resolve `IUserStore` /
 * `IAuthService`. Every save/no-save decision belongs to the caller (Settings,
 * onboarding, or the Timetable the Concerts view area selector).
 */
export class HomeAreaSelector {
	@bindable public onHomeSelected?: (code: string) => void | Promise<void>
	/**
	 * The currently active ISO 3166-2 code (e.g. `JP-13`), or null when none is
	 * active. Drives the selected-state highlight on the city / prefecture
	 * buttons. Supplied by the caller — the component does NOT derive it from any
	 * store. When null, no option is highlighted.
	 */
	@bindable public currentCode: string | null = null

	public regions = REGION_GROUPS
	public quickCities = QUICK_SELECT_CITIES
	public selectedRegion: RegionGroup | null = null

	/** The element holding the step, set by the template. */
	public stepContent: HTMLElement | null = null

	private stepToken = 0

	private readonly transitions = resolve(IViewTransitionService)

	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('HomeAreaSelector')

	/** A choice is being handed to the caller (saving the home). */
	private saving = false

	/** Why the last choice could not be saved. */
	public failure: ActionFailure | null = null

	/** Counts the openings: a save that fails after its own is told in a snack. */
	private opening = 0

	/** Start again from the first step, when the container opens or closes. */
	public reset(): void {
		this.opening++
		this.failure = null
		this.selectedRegion = null
	}

	/** The container closes, its content unchanged while it leaves. */
	public leave(): void {
		this.opening++
	}

	public unbinding(): void {
		this.leave()
	}

	public selectRegion(region: RegionGroup): void {
		this.showStep(region)
	}

	public backToRegions(): void {
		this.showStep(null)
	}

	/**
	 * Replace the regions with a region's prefectures, or the other way round,
	 * inside a View Transition: the step fades out, then the next fades in,
	 * the same motion both ways (`global.css`, `area-step`). The content is
	 * named only for the transition, so the page behind the sheet is not part
	 * of it, and the browser can skip the transition without losing the step.
	 */
	private showStep(region: RegionGroup | null): void {
		const content = this.stepContent
		if (!content) {
			this.selectedRegion = region
			return
		}
		let mine = 0
		void this.transitions.run(
			() => {
				this.selectedRegion = region
			},
			{
				set: () => {
					mine = ++this.stepToken
					content.dataset.stepping = ''
				},
				clear: () => {
					// A later step change skips this transition and owns the mark.
					if (mine === this.stepToken) delete content.dataset.stepping
				},
			},
		)
	}

	public selectQuickCity(code: string): Promise<void> {
		return this.confirmSelection(code)
	}

	public selectPrefecture(code: string): Promise<void> {
		return this.confirmSelection(code)
	}

	/**
	 * Hand the choice to the caller, which closes its container once it has
	 * handled it. When the caller rejects, saving the home failed: the choices
	 * stay, and say so, so the person can try again; the button shows its busy
	 * state meanwhile (`busy-on-click`).
	 */
	private async confirmSelection(code: string): Promise<void> {
		// One choice at a time: a tap on another area while the caller is still
		// saving the first is ignored, so the saves cannot race.
		if (this.saving) return
		this.saving = true
		this.failure = null
		const opening = this.opening
		this.logger.info('Home area selected', { code })
		try {
			await this.onHomeSelected?.(code)
		} catch (err) {
			this.failure = this.failureSnack.beside(
				this.opening === opening,
				actionFailure('homeAreaSelector.saveFailed', err),
			)
		} finally {
			this.saving = false
		}
	}
}
