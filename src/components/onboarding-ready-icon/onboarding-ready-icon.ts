import { bindable } from 'aurelia'

/**
 * The finished-timetable chip at the end of the onboarding ready link: a
 * calendar with a check that keeps sending out a ring of light. Decorative;
 * the link's text names where it leads.
 */
export class OnboardingReadyIcon {
	/** What the link leads to: the finished Timetable, or the Tier view. */
	@bindable public glyph: 'calendar-check' | 'tier-view' = 'calendar-check'
}
