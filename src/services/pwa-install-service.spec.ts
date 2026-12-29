import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type MockInstance,
	vi,
} from 'vitest'

const fakeLogger = {
	info: vi.fn(),
	warn: vi.fn(),
	error: vi.fn(),
	scopeTo: vi.fn(),
}
fakeLogger.scopeTo.mockReturnValue(fakeLogger)

let fakeOnboardingIsCompleted = false
const fakeOnboarding = {
	get isCompleted() {
		return fakeOnboardingIsCompleted
	},
}

let fakeIsAuthenticated = true
const fakeAuth = {
	get isAuthenticated() {
		return fakeIsAuthenticated
	},
}

const fakeAnalytics = { capture: vi.fn() }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token) => {
			const name = String(token)
			if (name.includes('Logger') || name.includes('ILogger')) return fakeLogger
			if (name.includes('Onboarding')) return fakeOnboarding
			if (name.includes('Auth')) return fakeAuth
			if (name.includes('Analytics')) return fakeAnalytics
			return {}
		}),
	}
})

import { StorageKeys } from '../constants/storage-keys'
import { Events } from '../lib/analytics/analytics-service'
import { PwaInstallService } from './pwa-install-service'

function makeBeforeInstallPromptEvent() {
	const event = new Event('beforeinstallprompt') as Event & {
		prompt: ReturnType<typeof vi.fn>
		userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
	}
	event.preventDefault = vi.fn()
	event.prompt = vi.fn().mockResolvedValue(undefined)
	event.userChoice = Promise.resolve({ outcome: 'accepted' as const })
	return event
}

describe('PwaInstallService', () => {
	let windowListeners: MockInstance<typeof window.addEventListener>

	beforeEach(() => {
		fakeOnboardingIsCompleted = false
		fakeIsAuthenticated = true
		localStorage.clear()
		vi.clearAllMocks()
		// Restore scopeTo after clearAllMocks (clearAllMocks resets mock implementations)
		fakeLogger.scopeTo.mockReturnValue(fakeLogger)
		// jsdom does not implement window.matchMedia
		window.matchMedia = vi.fn().mockImplementation((query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		}))
		windowListeners = vi.spyOn(window, 'addEventListener')
	})

	afterEach(() => {
		// A service of an earlier test would answer this window's events too.
		for (const [type, listener] of windowListeners.mock.calls) {
			window.removeEventListener(type, listener)
		}
		vi.restoreAllMocks()
	})

	describe('canShowFab — eligibility', () => {
		it('is false when onboarding is not completed', () => {
			fakeOnboardingIsCompleted = false
			const sut = new PwaInstallService()

			window.dispatchEvent(makeBeforeInstallPromptEvent())

			expect(sut.canShowFab).toBe(false)
		})

		it('is true after beforeinstallprompt fires and onboarding is completed', () => {
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()

			window.dispatchEvent(makeBeforeInstallPromptEvent())

			expect(sut.canShowFab).toBe(true)
		})

		it('is false when already installed via localStorage flag', () => {
			localStorage.setItem(StorageKeys.pwaInstalled, 'true')
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()

			window.dispatchEvent(makeBeforeInstallPromptEvent())

			expect(sut.canShowFab).toBe(false)
		})

		it('is false when running in standalone mode', () => {
			vi.spyOn(window, 'matchMedia').mockReturnValue({
				matches: true,
			} as MediaQueryList)
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()

			window.dispatchEvent(makeBeforeInstallPromptEvent())

			expect(sut.canShowFab).toBe(false)
		})
	})

	describe('evaluateAfterOnboarding', () => {
		it('sets canShowFab when beforeinstallprompt already fired and onboarding just completed', () => {
			fakeOnboardingIsCompleted = false
			const sut = new PwaInstallService()
			window.dispatchEvent(makeBeforeInstallPromptEvent())
			expect(sut.canShowFab).toBe(false)

			fakeOnboardingIsCompleted = true
			sut.evaluateAfterOnboarding()

			expect(sut.canShowFab).toBe(true)
		})
	})

	describe('install', () => {
		it('calls deferredPrompt.prompt() and clears canShowFab on accepted', async () => {
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()
			const event = makeBeforeInstallPromptEvent()
			window.dispatchEvent(event)

			await sut.install()

			expect(event.prompt).toHaveBeenCalledOnce()
			expect(sut.canShowFab).toBe(false)
		})

		it('keeps the offer when the native dialog is dismissed', async () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()
			const event = makeBeforeInstallPromptEvent()
			event.userChoice = Promise.resolve({ outcome: 'dismissed' as const })
			window.dispatchEvent(event)
			expect(sut.isOfferedInstalling).toBe(true)

			await sut.install()

			expect(sut.canShowFab).toBe(false)
			expect(sut.isOfferedInstalling).toBe(true)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('does nothing if no deferredPrompt', async () => {
			const sut = new PwaInstallService()

			await expect(sut.install()).resolves.toBeNull()
		})
	})

	describe('appinstalled event', () => {
		it('sets canShowFab to false and persists installed state', () => {
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()
			window.dispatchEvent(makeBeforeInstallPromptEvent())
			expect(sut.canShowFab).toBe(true)

			window.dispatchEvent(new Event('appinstalled'))

			expect(sut.canShowFab).toBe(false)
			expect(localStorage.getItem(StorageKeys.pwaInstalled)).toBe('true')
		})

		it('reports the install once, whatever started it', () => {
			// As global/home-screen-install "An installed app is reported" states.
			new PwaInstallService()

			window.dispatchEvent(new Event('appinstalled'))
			window.dispatchEvent(new Event('appinstalled'))

			expect(fakeAnalytics.capture.mock.calls).toEqual([
				[Events.PwaInstalled, { via: 'appinstalled' }],
			])
		})

		it('reports a confirmed install (iOS)', () => {
			const sut = new PwaInstallService()

			sut.confirmInstalled()

			expect(fakeAnalytics.capture).toHaveBeenCalledWith(Events.PwaInstalled, {
				via: 'confirmed',
			})
		})
	})

	describe('isIos', () => {
		it('returns false when BeforeInstallPromptEvent is in window', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.isIos).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})
	})

	describe('browserSupportsPwa', () => {
		it('returns true when BeforeInstallPromptEvent is in window', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.browserSupportsPwa).toBe(true)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('returns false when BeforeInstallPromptEvent is not in window', () => {
			const sut = new PwaInstallService()

			expect(sut.browserSupportsPwa).toBe(false)
		})
	})

	describe('isOfferedInstalling', () => {
		beforeEach(() => {
			fakeOnboardingIsCompleted = true
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Guest"
		it('is false for a guest', () => {
			fakeIsAuthenticated = false
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "During onboarding"
		it('is false until onboarding completes', () => {
			fakeOnboardingIsCompleted = false
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()
			expect(sut.isOfferedInstalling).toBe(false)

			fakeOnboardingIsCompleted = true

			expect(sut.isOfferedInstalling).toBe(true)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('is true for Chrome/Edge non-installed users', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(true)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('is true for iOS Safari non-installed users', () => {
			const originalUa = navigator.userAgent
			Object.defineProperty(navigator, 'userAgent', {
				value:
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
				configurable: true,
			})
			// No BeforeInstallPromptEvent → browserSupportsPwa is false → isIos true.
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(true)

			Object.defineProperty(navigator, 'userAgent', {
				value: originalUa,
				configurable: true,
			})
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Installed through the browser dialog"
		it('is false when already installed via localStorage flag', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			localStorage.setItem(StorageKeys.pwaInstalled, 'true')
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Opened from the home screen"
		it('is false when launched from the home screen on iOS', () => {
			Object.defineProperty(navigator, 'standalone', {
				value: true,
				configurable: true,
			})
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(false)

			delete (navigator as unknown as Record<string, unknown>).standalone
			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Opened from the home screen"
		it('is false in standalone display mode', () => {
			vi.spyOn(window, 'matchMedia').mockReturnValue({
				matches: true,
			} as MediaQueryList)
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('is false when the browser lacks PWA support and is not iOS', () => {
			const sut = new PwaInstallService()

			expect(sut.isOfferedInstalling).toBe(false)
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Installed through the browser dialog"
		it('becomes false on appinstalled', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()
			expect(sut.isOfferedInstalling).toBe(true)

			window.dispatchEvent(new Event('appinstalled'))

			expect(sut.isOfferedInstalling).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})
	})

	describe('runsFromHomeScreen', () => {
		it('is false in a browser tab', () => {
			expect(new PwaInstallService().runsFromHomeScreen).toBe(false)
		})

		// How the app knows that it runs from the home screen on an iPhone.
		it('is true when Safari reports navigator.standalone', () => {
			Object.defineProperty(navigator, 'standalone', {
				value: true,
				configurable: true,
			})
			expect(new PwaInstallService().runsFromHomeScreen).toBe(true)
			delete (navigator as unknown as Record<string, unknown>).standalone
		})

		it('is true in the standalone display mode', () => {
			vi.spyOn(window, 'matchMedia').mockReturnValue({
				matches: true,
			} as MediaQueryList)
			expect(new PwaInstallService().runsFromHomeScreen).toBe(true)
		})

		it('does not count an earlier install recorded on the device', () => {
			localStorage.setItem(StorageKeys.pwaInstalled, 'true')
			const sut = new PwaInstallService()

			expect(sut.isInstalled).toBe(true)
			expect(sut.runsFromHomeScreen).toBe(false)
		})
	})

	describe('startInstall', () => {
		beforeEach(() => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			fakeOnboardingIsCompleted = true
		})

		afterEach(() => {
			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Install from the action menu"
		// @spec components/infrastructure/fan/web/global/home-screen-install "Browser install prompt"
		it('opens the browser dialog and reports the answer with the place, then the install', async () => {
			const sut = new PwaInstallService()
			const event = makeBeforeInstallPromptEvent()
			window.dispatchEvent(event)

			await sut.startInstall('action_menu')

			expect(event.prompt).toHaveBeenCalledOnce()
			expect(sut.guidePlacement).toBeNull()
			expect(fakeAnalytics.capture).toHaveBeenCalledWith(
				Events.PwaInstallAnswered,
				{ answer: 'accepted', placement: 'action_menu' },
			)

			window.dispatchEvent(new Event('appinstalled'))

			expect(fakeAnalytics.capture).toHaveBeenCalledTimes(2)
			expect(fakeAnalytics.capture).toHaveBeenLastCalledWith(
				Events.PwaInstalled,
				{ via: 'appinstalled' },
			)
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "No browser prompt"
		it('opens the guide when the browser has offered no prompt', async () => {
			const sut = new PwaInstallService()

			await sut.startInstall('settings')

			expect(sut.guidePlacement).toBe('settings')
			expect(fakeAnalytics.capture).toHaveBeenCalledWith(
				Events.PwaInstallAnswered,
				{ answer: 'guide_opened', placement: 'settings' },
			)
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Install from the checkout completion screen"
		it('opens the guide from the checkout and names it in the answer', async () => {
			const sut = new PwaInstallService()

			await sut.startInstall('checkout')

			expect(sut.guidePlacement).toBe('checkout')
			expect(fakeAnalytics.capture).toHaveBeenCalledWith(
				Events.PwaInstallAnswered,
				{ answer: 'guide_opened', placement: 'checkout' },
			)
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Prompt arrives later"
		it('uses the browser dialog once its prompt arrives after the guide offer', async () => {
			const sut = new PwaInstallService()
			const event = makeBeforeInstallPromptEvent()

			window.dispatchEvent(event)
			await sut.startInstall('prompt_card')

			expect(event.prompt).toHaveBeenCalledOnce()
			expect(sut.guidePlacement).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Closing the guide early"
		it('closes the guide without recording an install', async () => {
			const sut = new PwaInstallService()
			await sut.startInstall('prompt_card')

			sut.closeGuide()

			expect(sut.guidePlacement).toBeNull()
			expect(localStorage.getItem(StorageKeys.pwaInstalled)).toBeNull()
			expect(sut.isOfferedInstalling).toBe(true)
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Going through the guide on iPhone"
		it('records the install and closes the guide when the fan confirms', async () => {
			const sut = new PwaInstallService()
			await sut.startInstall('prompt_card')

			sut.confirmInstalled()

			expect(sut.guidePlacement).toBeNull()
			expect(sut.isOfferedInstalling).toBe(false)
		})
	})

	describe('confirmInstalled', () => {
		// Confirmed in the guide, as global/home-screen-install "Installing is permanent" states.
		it('persists installed state and clears banner + fab visibility', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			fakeOnboardingIsCompleted = true
			const sut = new PwaInstallService()
			window.dispatchEvent(makeBeforeInstallPromptEvent())
			expect(sut.canShowFab).toBe(true)
			expect(sut.isOfferedInstalling).toBe(true)

			sut.confirmInstalled()

			expect(localStorage.getItem(StorageKeys.pwaInstalled)).toBe('true')
			expect(sut.canShowFab).toBe(false)
			expect(sut.isOfferedInstalling).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})
	})

	describe('canShowInstallOption', () => {
		it('is true when not installed and browser supports PWA', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			const sut = new PwaInstallService()

			expect(sut.canShowInstallOption).toBe(true)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('is false when already installed even if browser supports PWA', () => {
			Object.defineProperty(window, 'BeforeInstallPromptEvent', {
				value: class {},
				configurable: true,
			})
			localStorage.setItem(StorageKeys.pwaInstalled, 'true')
			const sut = new PwaInstallService()

			expect(sut.canShowInstallOption).toBe(false)

			delete (window as unknown as Record<string, unknown>)
				.BeforeInstallPromptEvent
		})

		it('is false when the browser does not support PWA install', () => {
			const sut = new PwaInstallService()

			expect(sut.canShowInstallOption).toBe(false)
		})
	})
})
