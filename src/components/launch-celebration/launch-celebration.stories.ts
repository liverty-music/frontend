import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { StorageKeys } from '../../constants/storage-keys'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import ja from '../../locales/ja/translation.json'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IHapticService } from '../../services/haptic-service'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { CelebrationOverlay } from '../celebration-overlay/celebration-overlay'
import { LaunchCelebration } from './launch-celebration'

const t = ja.launch

/** The first launch from the home screen, with the services that gate it. */
function story(accept = fn(async () => 'granted')) {
	return defineAureliaStory({
		template: '<launch-celebration></launch-celebration>',
		register: [
			LaunchCelebration,
			CelebrationOverlay,
			BusyOnClickCustomAttribute,
		],
		items: [
			Registration.instance(IPwaInstallService, { runsFromHomeScreen: true }),
			Registration.instance(IAuthService, { isAuthenticated: true }),
			Registration.instance(IOnboardingService, { isCompleted: true }),
			Registration.instance(IPromptCoordinator, {
				isCelebrationOpen: false,
				isPostSignupSurfaceOpen: false,
			}),
			Registration.instance(INotificationPromptService, {
				pushState: fn(async () => 'offerable'),
				accept,
			}),
			Registration.instance(IAudioEngine, {
				unlock: fn(),
				playCelebration: fn(),
			}),
			Registration.instance(IHapticService, { pulse: fn() }),
			Registration.instance(IAnimationPreference, { reducedMotion: false }),
		],
	})
}

const meta = {
	title: 'Components/LaunchCelebration',
	component: LaunchCelebration,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	beforeEach: () => {
		// The celebration is once per device: each story starts as a new one.
		localStorage.removeItem(StorageKeys.launchCelebrated)
		const lang = document.documentElement.lang
		document.documentElement.lang = 'ja'
		return () => {
			document.documentElement.lang = lang
		}
	},
} satisfies Meta<typeof LaunchCelebration>

export default meta
type Story = StoryObj<typeof meta>

/** Close the open sheet at the end of a test run (see the post-signup stories). */
function closeSheetsAfterTest(): void {
	if (import.meta.env.MODE !== 'test') return
	for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
		el.hidePopover()
	}
}

/** The first launch: the overlay says 「開演準備 OK！」 and the flag is spent. */
export const FirstLaunch = {
	tags: ['reduced-motion'],
	render: () => story(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/home-screen-install "iPhone opened from the new icon"
		const overlay = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLElement>(
				'.celebration-overlay',
			)
			if (!el) throw new Error('no overlay')
			return el
		})
		await expect(overlay.textContent).toContain(t.celebration)
		// Once per device.
		await expect(localStorage.getItem(StorageKeys.launchCelebrated)).toBe(
			'true',
		)
	},
} satisfies Story

/** After the tap, the push offer sheet asks the one question. */
export const PushOfferAfterTheCelebration = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/home-screen-install "iPhone opened from the new icon"
		const overlay = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLElement>(
				'.celebration-overlay',
			)
			if (!el) throw new Error('no overlay')
			return el
		})
		await userEvent.click(overlay)

		const body = within(canvasElement.ownerDocument.body)
		const heading = await body.findByRole('heading', { name: t.pushTitle })
		await waitFor(() => expect(heading).toBeVisible())
		await expect(body.getByRole('button', { name: t.pushEnable })).toBeVisible()
		await expect(body.getByRole('button', { name: t.pushLater })).toBeVisible()
		closeSheetsAfterTest()
	},
} satisfies Story
