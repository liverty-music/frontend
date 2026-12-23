import { DI, ILogger, observable, resolve } from 'aurelia'

import {
	loadOnboardingComplete,
	saveOnboardingComplete,
} from '../adapter/storage/onboarding-storage'
import { loadOnboardingStory } from '../adapter/storage/onboarding-story-storage'

export const IOnboardingService = DI.createInterface<IOnboardingService>(
	'IOnboardingService',
	(x) => x.singleton(OnboardingService),
)

export interface IOnboardingService extends OnboardingService {}

/**
 * Singleton service owning the single onboarding flag.
 *
 * Onboarding is modeled as one persisted, latched boolean rather than an ordered
 * step machine. The backing `onboardingComplete` field is `@observable` so the
 * derived `isOnboarding` / `isCompleted` getters notify dependent bindings and
 * watchers (`pwa-install-service` `@watch(isCompleted)`, the `app-shell.html`
 * `if.bind`, timetable/my-artists `isOnboarding` template bindings).
 */
export class OnboardingService {
	private readonly logger = resolve(ILogger).scopeTo('OnboardingService')

	@observable public onboardingComplete: boolean = loadOnboardingComplete()

	/** Chosen at start-up, before this service exists. */
	private readonly story = loadOnboardingStory()

	/** Onboarding by way of the tier list: Discovery leads to the Tier view. */
	public get followsTierStory(): boolean {
		return this.isOnboarding && this.story === 'tier'
	}

	/** Persist the flag to localStorage on change. */
	public onboardingCompleteChanged(newValue: boolean): void {
		saveOnboardingComplete(newValue)
	}

	/** Whether the user is currently in the first-run onboarding flow. */
	public get isOnboarding(): boolean {
		return !this.onboardingComplete
	}

	/** Whether onboarding has been completed (retained for call-site compatibility). */
	public get isCompleted(): boolean {
		return !this.isOnboarding
	}

	/**
	 * One-way completion latch. Once onboarding is finished it never returns to
	 * the onboarding state except via an explicit fresh-onboarding reset.
	 * Idempotent — a second call is a no-op.
	 */
	public finish(): void {
		if (this.onboardingComplete) return
		this.logger.info('Onboarding finished')
		this.onboardingComplete = true
	}
}
