import { resolve, watch } from 'aurelia'

import {
	hasCelebratedLaunch,
	markLaunchCelebrated,
} from '../../adapter/storage/launch-celebration-storage'
import { IAuthService } from '../../services/auth-service'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { IPwaInstallService } from '../../services/pwa-install-service'

/**
 * The first launch of the app from the home screen, celebrated once per
 * device: the celebration overlay 「開演準備 OK！」, then, for a fan who can
 * be offered push, a sheet that offers it (OpenSpec global/home-screen-install,
 * "Opening from the home screen for the first time is celebrated").
 *
 * It waits for a signed-in fan who finished onboarding, and for the screen to
 * be clear of another celebration or the post-signup sheet, so a launch that
 * lands on one of them is celebrated at a later one.
 */
export class LaunchCelebration {
	public showCelebration = false
	public pushSheetOpen = false

	private started = false

	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly auth = resolve(IAuthService)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly prompts = resolve(IPromptCoordinator)
	private readonly notificationPrompt = resolve(INotificationPromptService)

	/** Whether the launch can be celebrated now. */
	public get isReady(): boolean {
		return (
			!this.started &&
			this.pwaInstall.runsFromHomeScreen &&
			this.auth.isAuthenticated &&
			this.onboarding.isCompleted &&
			!this.prompts.isCelebrationOpen &&
			!this.prompts.isPostSignupSurfaceOpen &&
			!hasCelebratedLaunch()
		)
	}

	public binding(): void {
		this.startWhenReady()
	}

	@watch((vm: LaunchCelebration) => vm.isReady)
	protected isReadyChanged(): void {
		this.startWhenReady()
	}

	private startWhenReady(): void {
		if (!this.isReady) return
		this.started = true
		this.showCelebration = true
	}

	/** The celebration is on screen: spend the once-per-device flag. */
	public onOpened(): void {
		markLaunchCelebrated()
	}

	/** The fan tapped the celebration away; it fades as it goes. */
	public onTapped(): void {
		this.showCelebration = false
	}

	/** The celebration has gone: offer push where the fan can have it. */
	public async onDismissed(): Promise<void> {
		if ((await this.notificationPrompt.pushState()) === 'offerable') {
			this.pushSheetOpen = true
		}
	}

	public async enable(): Promise<void> {
		this.pushSheetOpen = false
		await this.notificationPrompt.accept({ source: 'launch_sheet' })
	}

	public close(): void {
		this.pushSheetOpen = false
	}
}
