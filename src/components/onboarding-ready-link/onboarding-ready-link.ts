import { bindable, INode, resolve } from 'aurelia'

/**
 * The onboarding progress once the timetable is ready: the link to the
 * Timetable, or to the Tier view on the tier list story, ringed by a turning
 * band of light. `onboarding-progress` shows it in place of the ring.
 */
export class OnboardingReadyLink {
	/** The tier list story: 「次へ」 to My Artists' Tier view. */
	@bindable public tierStory = false

	private readonly element = resolve(INode) as HTMLElement

	/** Says the tier list story's link was taken; the router follows it. */
	public next(): boolean {
		this.element.dispatchEvent(new CustomEvent('tier-next', { bubbles: true }))
		return true
	}
}
