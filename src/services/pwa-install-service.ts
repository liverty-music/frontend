import { DI, ILogger, observable, resolve, watch } from 'aurelia'

import { StorageKeys } from '../constants/storage-keys'
import { Events, IAnalyticsService } from '../lib/analytics/analytics-service'
import type { PwaInstallPlacement } from './analytics-events'
import { IAuthService } from './auth-service'
import { IOnboardingService } from './onboarding-service'

export type { PwaInstallPlacement }

export const IPwaInstallService = DI.createInterface<IPwaInstallService>(
	'IPwaInstallService',
	(x) => x.singleton(PwaInstallService),
)

export interface IPwaInstallService extends PwaInstallService {}

export class PwaInstallService {
	private readonly logger = resolve(ILogger).scopeTo('PwaInstallService')
	private readonly onboarding = resolve(IOnboardingService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly auth = resolve(IAuthService)

	private deferredPrompt: BeforeInstallPromptEvent | null = null
	@observable private installed = false

	@observable public canShowFab = false

	/**
	 * The place whose 開演準備 guide is open, or null when none is. The guide
	 * sheet in the shell opens while it is set.
	 */
	@observable public guidePlacement: PwaInstallPlacement | null = null

	constructor() {
		this.installed = this.detectInstalled()
		this.listenForInstallPrompt()
		this.listenForAppInstalled()
		this.evaluateVisibility()
	}

	/**
	 * Whether the fan is offered installing (OpenSpec global/home-screen-install,
	 * "Who is offered installing"): signed in, onboarding completed, the app not
	 * on the home screen yet, on a browser that can install it. Unlike
	 * `canShowFab` it does not need `beforeinstallprompt` to have been captured
	 * and includes iOS Safari, where the guide stands in for the browser's own
	 * dialog. A getter over observed state, so an offer follows the app being
	 * installed and onboarding completing without a reload.
	 */
	public get isOfferedInstalling(): boolean {
		return (
			!this.installed &&
			this.onboarding.isCompleted &&
			this.auth.isAuthenticated &&
			(this.browserSupportsPwa || this.isIos)
		)
	}

	private detectInstalled(): boolean {
		if (localStorage.getItem(StorageKeys.pwaInstalled) === 'true') return true
		return this.runsFromHomeScreen
	}

	/**
	 * Whether this page was opened from the home screen icon: the browser
	 * reports `navigator.standalone` (iOS Safari) or the `standalone` display
	 * mode. A device flag of an earlier install does not count; it says the
	 * app was added, not that this launch came from the icon.
	 */
	public get runsFromHomeScreen(): boolean {
		if (
			'standalone' in navigator &&
			(navigator as { standalone?: boolean }).standalone === true
		)
			return true
		return window.matchMedia('(display-mode: standalone)').matches
	}

	/** Whether the app runs from, or was recorded as added to, the home screen. */
	get isInstalled(): boolean {
		return this.installed
	}

	get isIos(): boolean {
		if (this.browserSupportsPwa) return false
		if (/iphone|ipad|ipod/i.test(navigator.userAgent)) return true
		// iPadOS 13+ reports a macOS desktop user-agent; detect via touch capability
		return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
	}

	// True when the browser exposes the PWA install API (Chrome/Edge/Samsung
	// Internet). False on iOS Safari and other browsers without it.
	get browserSupportsPwa(): boolean {
		return 'BeforeInstallPromptEvent' in window
	}

	// Whether the PostSignupDialog should offer an install path. Unlike
	// `canShowFab`, this does not require the `beforeinstallprompt` event to
	// have been captured — a manual instruction fallback covers that case.
	get canShowInstallOption(): boolean {
		return !this.installed && this.browserSupportsPwa
	}

	private listenForInstallPrompt(): void {
		window.addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault()
			this.deferredPrompt = e as BeforeInstallPromptEvent
			this.evaluateVisibility()
		})
	}

	private listenForAppInstalled(): void {
		window.addEventListener('appinstalled', () => {
			this.logger.info('App installed')
			this.markInstalled('appinstalled')
		})
	}

	// Single source of truth for recording an install: persists the flag and
	// clears every visibility signal. Shared by the `appinstalled` event and the
	// explicit iOS `confirmInstalled()` path so the two can never diverge.
	private markInstalled(via: 'appinstalled' | 'confirmed'): void {
		if (!this.installed) {
			this.analytics.capture(Events.PwaInstalled, { via })
		}
		this.installed = true
		localStorage.setItem(StorageKeys.pwaInstalled, 'true')
		this.deferredPrompt = null
		this.canShowFab = false
		this.guidePlacement = null
	}

	private evaluateVisibility(): void {
		const eligible =
			!this.installed &&
			this.onboarding.isCompleted &&
			(this.deferredPrompt !== null || this.isIos)

		this.canShowFab = eligible
		if (this.canShowFab) {
			this.logger.info('PWA install FAB ready to show')
		}
	}

	// Explicit install confirmation, primarily for iOS where the `appinstalled`
	// event is unreliable. Records the install so the banner is permanently
	// removed; a subsequent standalone launch re-confirms via `detectInstalled`.
	public confirmInstalled(): void {
		this.markInstalled('confirmed')
	}

	@watch((vm: PwaInstallService) => vm.onboarding.isCompleted)
	public onboardingCompletedChanged(isCompleted: boolean): void {
		if (!isCompleted) return
		this.evaluateVisibility()
	}

	public evaluateAfterOnboarding(): void {
		this.onboardingCompletedChanged(this.onboarding.isCompleted)
	}

	/** Opens the device's install request; returns the fan's answer. */
	public async install(): Promise<'accepted' | 'dismissed' | null> {
		if (!this.deferredPrompt) return null

		this.deferredPrompt.prompt()
		const { outcome } = await this.deferredPrompt.userChoice
		this.logger.info('PWA install prompt outcome', { outcome })

		this.deferredPrompt = null
		this.canShowFab = false
		return outcome
	}

	/**
	 * Start installing from an offer in `placement`: open the browser's own
	 * install dialog when it has offered one, otherwise the guide. Reports the
	 * fan's answer with the place it was started from. Every place that offers
	 * installing calls this one method.
	 */
	public async startInstall(placement: PwaInstallPlacement): Promise<void> {
		if (this.deferredPrompt) {
			const answer = await this.install()
			if (answer !== null) {
				this.analytics.capture(Events.PwaInstallAnswered, {
					answer,
					placement,
				})
			}
			return
		}
		this.guidePlacement = placement
		this.analytics.capture(Events.PwaInstallAnswered, {
			answer: 'guide_opened',
			placement,
		})
	}

	/** Close the guide without recording anything. */
	public closeGuide(): void {
		this.guidePlacement = null
	}
}

interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
