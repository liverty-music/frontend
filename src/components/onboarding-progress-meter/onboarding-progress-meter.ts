import { bindable } from 'aurelia'

/**
 * The ring of light of the onboarding progress: a groove filled clockwise
 * from the top up to `percent`, with a spark at the leading end of the light
 * that flares on every rise. `onboarding-progress` places it in the page
 * header and names it.
 */
export class OnboardingProgressMeter {
	/** How full the ring is, from 0 to 100. */
	@bindable public percent = 0

	/** 0 or 1, alternating with every rise of the value (see the spark). */
	@bindable public rise = 0

	/** The progress bar's accessible name. */
	@bindable public label = ''
}
