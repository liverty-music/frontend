import { bindable, ILogger, resolve } from 'aurelia'

import { animationsFinished } from '../../lib/dom/animations-finished'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { IHapticService } from '../../services/haptic-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'

/** Pieces in the post-signup confetti burst. */
const CONFETTI_PIECES = 40
/** Number of palette colors (`--_c1` … `--_c10` in confetti-burst.css). */
const CONFETTI_COLORS = 10
const CONFETTI_SHAPES = ['square', 'circle', 'strip'] as const
/** Short-long-short pulse that accompanies the post-signup burst. */
const CELEBRATION_VIBRATION = [30, 40, 60]

/** One piece of the burst; the template sets each value as a custom property. */
export interface ConfettiPiece {
	shape: (typeof CONFETTI_SHAPES)[number]
	dx: string
	dy: string
	size: string
	spin: string
	duration: string
	delay: string
	color: string
}

function between(min: number, max: number): number {
	return min + Math.random() * (max - min)
}

/**
 * One burst from the centre of the screen: each piece flies out at its own
 * angle and distance, with its own size, shape, speed and spin. The values
 * are custom properties so one `@keyframes` animates every piece.
 */
export function makeConfetti(count = CONFETTI_PIECES): ConfettiPiece[] {
	return Array.from({ length: count }, (_, i) => {
		const angle = between(0, Math.PI * 2)
		const distance = between(28, 58)
		return {
			shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length],
			dx: `${(Math.cos(angle) * distance).toFixed(1)}vmin`,
			// Pieces drift down as they fly, like paper under gravity.
			dy: `${(Math.sin(angle) * distance + between(8, 20)).toFixed(1)}vmin`,
			size: `${between(6, 13).toFixed(1)}px`,
			spin: `${Math.round(between(-900, 900))}deg`,
			duration: `${Math.round(between(1100, 1900))}ms`,
			delay: `${Math.round(between(0, 140))}ms`,
			color: `var(--_c${(i % CONFETTI_COLORS) + 1})`,
		}
	})
}

export class CelebrationOverlay {
	@bindable public message = ''
	@bindable public subMessage = ''
	/** Optional third line inviting the tap that dismisses the overlay. */
	@bindable public hint = ''
	/**
	 * The post-signup tier: confetti, a sound and a vibration. When false (light
	 * tier) the overlay shows its text only.
	 */
	@bindable public confetti = true
	@bindable public onOpen?: () => void
	/** The fan tapped: the screen takes the overlay away. */
	@bindable public onDismiss?: () => void
	/** The overlay has faded out after that tap. */
	@bindable public onDismissed?: () => void

	/** The burst of this showing; empty for the light tier and reduced motion. */
	public pieces: ConfettiPiece[] = []
	public outputEl?: HTMLElement
	private dismissed = false

	private readonly logger = resolve(ILogger).scopeTo('CelebrationOverlay')
	private readonly audio = resolve(IAudioEngine)
	private readonly haptic = resolve(IHapticService)
	private readonly prompts = resolve(IPromptCoordinator)
	private readonly animation = resolve(IAnimationPreference)

	public attaching(): void {
		// The view is reused when the screen shows it again: before it is in the
		// page, so that it fades in from the start.
		this.dismissed = false
		if (this.outputEl) this.outputEl.dataset.state = 'active'
	}

	public attached(): void {
		this.prompts.isCelebrationOpen = true
		if (this.confetti) this.celebrate()
		this.logger.info('Celebration overlay shown')
		// Notify caller on open (e.g. to advance onboarding step)
		this.onOpen?.()
	}

	/**
	 * Fades out when the fan dismissed it; a screen the fan is leaving takes it
	 * at once.
	 */
	public detaching(): void | Promise<void> {
		const el = this.outputEl
		if (!this.dismissed || !el) {
			this.prompts.isCelebrationOpen = false
			return
		}
		// Under reduced motion too: the fade is then the short one (100 ms).
		el.dataset.state = 'exiting'
		return animationsFinished(el).then(() => {
			// After the caller, so that a dialog it opens next is reported before
			// this surface is reported gone.
			this.onDismissed?.()
			this.prompts.isCelebrationOpen = false
		})
	}

	/**
	 * Tap anywhere on the overlay to dismiss it. Heard on `click` alone: a fade
	 * that started on `pointerdown` could end under a finger still down, and the
	 * `click` that follows would then count as a tap on the page.
	 */
	public onTap(): void {
		if (this.dismissed) return
		this.dismissed = true
		this.onDismiss?.()
	}

	/**
	 * Post-signup effects. Reduced motion drops the confetti and the vibration;
	 * the sound follows the app's mute setting. The browser allows sound and
	 * vibration only once the fan has interacted with the page, so a fan who
	 * lands here straight from the sign-up redirect sees the burst alone.
	 */
	private celebrate(): void {
		const reduced = this.animation.reducedMotion
		this.pieces = reduced ? [] : makeConfetti()
		if (!this.hasUserActivation()) return
		this.audio.unlock()
		this.audio.playCelebration()
		if (!reduced) this.haptic.pulse(CELEBRATION_VIBRATION)
	}

	/** Where the browser does not report activation, assume the fan has tapped. */
	private hasUserActivation(): boolean {
		return navigator.userActivation?.hasBeenActive ?? true
	}
}
