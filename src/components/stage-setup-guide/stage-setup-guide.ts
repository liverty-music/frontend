import { computed, resolve, watch } from 'aurelia'

import { IAudioEngine } from '../../services/audio-engine'
import { IHapticService } from '../../services/haptic-service'
import { IPwaInstallService } from '../../services/pwa-install-service'

/** The guide has three steps, shown as three stage lights. */
export const STAGE_STEPS = 3

/**
 * The tap sound's pitch for each light. The sound engine takes a hue in
 * degrees; these are the app's magenta, electric blue and lime.
 */
const LIGHT_HUES = [330, 220, 110] as const

/** Where a light stands: not reached, in progress, or switched on. */
export type StageLightState = 'off' | 'current' | 'on'

export type StageArrowEdge = 'bottom' | 'top' | null

/**
 * The 開演準備 guide: adding the app to the home screen, told as setting up a
 * stage. Three lights come on one by one while the fan does the steps in the
 * browser. The sheet is open while the install service holds a guide
 * placement; closing it records nothing, and 「追加したよ」 on the last step
 * records the install (OpenSpec global/home-screen-install, "The 開演準備
 * guide").
 */
export class StageSetupGuide {
	/** The step in progress, from 0; `STAGE_STEPS` once the fan has finished. */
	public step = 0
	/** The light that flares now, or -1. */
	public flaring = -1
	/**
	 * Whether the light of the step in progress has finished turning on. 「次へ」
	 * is replaced by 「追加したよ」 in the same spot, so a double tap on 「次へ」
	 * would otherwise confirm an install the fan has not done: the last button
	 * waits for the browser to report that its light has settled.
	 */
	public settled = true
	public readonly lights = Array.from({ length: STAGE_STEPS }, (_, i) => i)

	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly audio = resolve(IAudioEngine)
	private readonly haptic = resolve(IHapticService)

	/** Whether the steps are Safari's (iPhone and iPad) or another browser's. */
	public readonly platform: 'ios' | 'other' = this.pwaInstall.isIos
		? 'ios'
		: 'other'

	/** Whether the guide sheet is open: the install service holds a placement. */
	public get isOpen(): boolean {
		return this.pwaInstall.guidePlacement !== null
	}

	// Each opening starts at the first step.
	@watch((vm: StageSetupGuide) => vm.isOpen)
	protected isOpenChanged(open: boolean): void {
		if (!open) return
		this.step = 0
		this.flaring = -1
		this.settled = true
	}

	public get isLastStep(): boolean {
		return this.step >= STAGE_STEPS - 1
	}

	/** The counter's number, never past the last step. */
	public get shownStep(): number {
		return Math.min(this.step, STAGE_STEPS - 1) + 1
	}

	/** The key of the current step's text. */
	public get stepKey(): string {
		return `stageSetup.${this.platform}.step${this.shownStep}`
	}

	/**
	 * Where Safari puts its share button, which the arrow of the first step
	 * points to: the bottom toolbar on iPhone, the top toolbar on iPad.
	 */
	public get arrowEdge(): StageArrowEdge {
		if (this.platform !== 'ios' || this.step !== 0) return null
		return /iphone|ipod/i.test(navigator.userAgent) ? 'bottom' : 'top'
	}

	// Called from the template: `@computed` makes the binding follow `step`.
	@computed
	public lightState(index: number): StageLightState {
		if (index < this.step) return 'on'
		return index === this.step ? 'current' : 'off'
	}

	/** 「次へ」: flare the current light, tick, and go to the next step. */
	public next(): void {
		this.tick(this.step)
		this.flaring = this.step
		this.step += 1
		this.settled = false
	}

	/** 「追加したよ」: light the last light, record the install and close. */
	public done(): void {
		if (!this.settled) return
		this.tick(this.step)
		this.flaring = this.step
		this.step = STAGE_STEPS
		this.pwaInstall.confirmInstalled()
	}

	/** The sheet is closed at any step: nothing is recorded. */
	public close(): void {
		this.pwaInstall.closeGuide()
	}

	/** A light finished a transition: the current one has settled. */
	public onLightSettled(index: number): void {
		if (index === this.step) this.settled = true
	}

	/** The flare of a light ended. */
	public onFlareEnd(index: number): void {
		if (this.flaring === index) this.flaring = -1
	}

	/**
	 * The tap sound and the haptic tick go through the services the fan's
	 * sound and vibration settings already govern.
	 */
	private tick(index: number): void {
		this.audio.unlock()
		this.audio.playTap(LIGHT_HUES[index] ?? LIGHT_HUES[0])
		this.haptic.tap()
	}
}
