import { bindable } from 'aurelia'

/**
 * How close the fan's onboarding timetable is to ready, shown by Discovery at
 * the trailing end of the page header: a ring of light that fills with every
 * follow, 「完成まで」 and the percent. At ready it becomes the link that
 * opens the Timetable. The caller decides when it is shown (onboarding only,
 * not in search mode) and computes `value`.
 */
export class OnboardingProgress {
	/** Readiness from 0 to 1 (see `timetableReadiness`). */
	@bindable public value = 0
	/** Ready leads to the Tier view instead (the tier list story). */
	@bindable public tierStory = false

	/**
	 * Counts the rises of the value, so the leading spark flares once per
	 * follow: the template alternates between two identical keyframes, which
	 * restarts the animation.
	 */
	public rises = 0

	public get percent(): number {
		return Math.round(Math.min(1, Math.max(0, Number(this.value) || 0)) * 100)
	}

	public get ready(): boolean {
		return this.percent >= 100
	}

	public valueChanged(next: number, previous: number): void {
		if (Number(next) > Number(previous)) this.rises += 1
	}
}
