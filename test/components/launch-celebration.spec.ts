import { Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LaunchCelebration } from '../../src/components/launch-celebration/launch-celebration'
import { StorageKeys } from '../../src/constants/storage-keys'
import { IAuthService } from '../../src/services/auth-service'
import { INotificationPromptService } from '../../src/services/notification-prompt-service'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { IPromptCoordinator } from '../../src/services/prompt-coordinator'
import { IPwaInstallService } from '../../src/services/pwa-install-service'
import { createTestContainer } from '../helpers/create-container'

describe('LaunchCelebration', () => {
	let pwa: { runsFromHomeScreen: boolean }
	let auth: { isAuthenticated: boolean }
	let onboarding: { isCompleted: boolean }
	let prompts: { isCelebrationOpen: boolean; isPostSignupSurfaceOpen: boolean }
	let notificationPrompt: {
		pushState: ReturnType<typeof vi.fn>
		accept: ReturnType<typeof vi.fn>
	}

	function create(): LaunchCelebration {
		const container = createTestContainer(
			Registration.instance(IPwaInstallService, pwa),
			Registration.instance(IAuthService, auth),
			Registration.instance(IOnboardingService, onboarding),
			Registration.instance(IPromptCoordinator, prompts),
			Registration.instance(INotificationPromptService, notificationPrompt),
		)
		const sut = container.invoke(LaunchCelebration)
		sut.binding()
		return sut
	}

	beforeEach(() => {
		localStorage.clear()
		pwa = { runsFromHomeScreen: true }
		auth = { isAuthenticated: true }
		onboarding = { isCompleted: true }
		prompts = { isCelebrationOpen: false, isPostSignupSurfaceOpen: false }
		notificationPrompt = {
			pushState: vi.fn(async () => 'offerable'),
			accept: vi.fn(async () => 'granted'),
		}
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "iPhone opened from the new icon"
	it('celebrates the first launch from the home screen', () => {
		const sut = create()

		expect(sut.showCelebration).toBe(true)
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "Second launch"
	it('celebrates once per device: the flag is spent when the celebration opens', () => {
		const first = create()
		first.onOpened()
		expect(localStorage.getItem(StorageKeys.launchCelebrated)).toBe('true')

		expect(create().showCelebration).toBe(false)
	})

	it('does not celebrate a launch from a browser tab', () => {
		pwa.runsFromHomeScreen = false

		expect(create().showCelebration).toBe(false)
	})

	it('waits for a signed-in fan who finished onboarding', () => {
		auth.isAuthenticated = false
		expect(create().showCelebration).toBe(false)

		auth.isAuthenticated = true
		onboarding.isCompleted = false
		expect(create().showCelebration).toBe(false)
	})

	it('leaves the launch for later while another celebration or the post-signup sheet is open', () => {
		prompts.isCelebrationOpen = true
		expect(create().showCelebration).toBe(false)

		prompts.isCelebrationOpen = false
		prompts.isPostSignupSurfaceOpen = true
		expect(create().showCelebration).toBe(false)
		// Nothing was spent, so a later launch is celebrated.
		expect(localStorage.getItem(StorageKeys.launchCelebrated)).toBeNull()
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "iPhone opened from the new icon"
	it('offers push after the celebration to an eligible fan', async () => {
		const sut = create()
		sut.onTapped()
		expect(sut.showCelebration).toBe(false)

		await sut.onDismissed()

		expect(sut.pushSheetOpen).toBe(true)
	})

	it('offers nothing when the fan cannot be offered push', async () => {
		notificationPrompt.pushState.mockResolvedValue('on')
		const sut = create()

		await sut.onDismissed()

		expect(sut.pushSheetOpen).toBe(false)
	})

	it('turns push on from the sheet and reports where it started', async () => {
		const sut = create()
		await sut.onDismissed()

		await sut.enable()

		expect(notificationPrompt.accept).toHaveBeenCalledWith({
			source: 'launch_sheet',
		})
		expect(sut.pushSheetOpen).toBe(false)
	})
})
