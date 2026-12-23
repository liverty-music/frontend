import { DI, observable } from 'aurelia'

import {
	loadAnimation,
	saveAnimation,
} from '../adapter/storage/animation-preference-storage'

export const IAnimationPreference = DI.createInterface<IAnimationPreference>(
	'IAnimationPreference',
	(x) => x.singleton(AnimationPreference),
)

export interface IAnimationPreference extends AnimationPreference {}

/**
 * The one reader of the device's reduced-motion setting (`reducedMotion`, which
 * can be watched), and whether the app's continuous decorative motion runs: the action menu's
 * equalizer and the Tickets screen's stage. The fan's choice is kept on the
 * device; until they choose, it is off when the device asks to reduce motion
 * and on otherwise.
 *
 * The root element carries the value as `data-animation="on" | "off"`, and
 * those two loops are keyed on it instead of on `prefers-reduced-motion`, so
 * a fan's choice overrides the device. Every other motion keeps following
 * the device: `reducedMotion` here, `prefers-reduced-motion` in stylesheets.
 */
export class AnimationPreference {
	private readonly reduceMotion = window.matchMedia(
		'(prefers-reduced-motion: reduce)',
	)
	private chosen = loadAnimation()

	/** The value in effect. */
	public enabled = false

	/** Whether the device asks for reduced motion. */
	@observable public reducedMotion = this.reduceMotion.matches

	constructor() {
		this.apply()
		// The preference lives as long as the app, and so does this listener.
		this.reduceMotion.addEventListener('change', () => {
			this.reducedMotion = this.reduceMotion.matches
			this.apply()
		})
	}

	/** Turn the motion the other way and keep that choice. */
	public toggle(): void {
		this.chosen = !this.enabled
		saveAnimation(this.chosen)
		this.apply()
	}

	private apply(): void {
		this.enabled = this.chosen ?? !this.reduceMotion.matches
		document.documentElement.dataset.animation = this.enabled ? 'on' : 'off'
	}
}
