import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { observable, Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { expectTargets } from '../../../.storybook/target-size'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import en from '../../locales/en/translation.json'
import ja from '../../locales/ja/translation.json'
import { IAudioEngine } from '../../services/audio-engine'
import { IHapticService } from '../../services/haptic-service'
import {
	IPwaInstallService,
	type PwaInstallPlacement,
} from '../../services/pwa-install-service'
import { StageSetupGuide } from './stage-setup-guide'

/**
 * The install service as the guide sees it: the placement that opens the
 * sheet (a plain `@observable`, as in the service) and the two ways out.
 */
class FakeInstallService {
	@observable public guidePlacement: PwaInstallPlacement | null = 'settings'
	public readonly confirmInstalled = fn(() => {
		this.guidePlacement = null
	})
	public readonly closeGuide = fn(() => {
		this.guidePlacement = null
	})

	public constructor(public readonly isIos: boolean) {}
}

function story(ios: boolean) {
	const install = new FakeInstallService(ios)
	const audio = { unlock: fn(), playTap: fn() }
	const haptic = { tap: fn() }
	return {
		install,
		audio,
		haptic,
		render: () =>
			defineAureliaStory({
				template: '<stage-setup-guide></stage-setup-guide>',
				register: [StageSetupGuide],
				items: [
					Registration.instance(IPwaInstallService, install),
					Registration.instance(IAudioEngine, audio),
					Registration.instance(IHapticService, haptic),
				],
			}),
	}
}

const meta = {
	title: 'Components/StageSetupGuide',
	component: StageSetupGuide,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	beforeEach: () => {
		const lang = document.documentElement.lang
		document.documentElement.lang = 'ja'
		return () => {
			document.documentElement.lang = lang
		}
	},
} satisfies Meta<typeof StageSetupGuide>

export default meta
type Story = StoryObj<typeof meta>

/** Close the open sheet at the end of a test run (see the bottom-sheet stories). */
function closeSheetsAfterTest(): void {
	if (import.meta.env.MODE !== 'test') return
	for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
		el.hidePopover()
	}
}

function lights(canvasElement: HTMLElement): HTMLElement[] {
	return [
		...canvasElement.ownerDocument.querySelectorAll<HTMLElement>(
			'.stage-light',
		),
	]
}

const states = (canvasElement: HTMLElement) =>
	lights(canvasElement).map((el) => el.dataset.state)

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

async function openGuide(canvasElement: HTMLElement) {
	const body = within(canvasElement.ownerDocument.body)
	const heading = await body.findByRole('heading', {
		name: ja.stageSetup.title,
	})
	await waitFor(() => expect(heading).toBeVisible())
	return body
}

const iphone = story(true)

/** iPhone in Safari: three steps, the arrow towards the bottom toolbar. */
export const GuideOnIphone = {
	tags: ['reduced-motion'],
	render: iphone.render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/home-screen-install "Going through the guide on iPhone"
		const body = await openGuide(canvasElement)
		await expect(body.getByText(ja.stageSetup.lead)).toBeVisible()
		const counter = body.getByTestId('stage-setup-counter')
		await expect(counter).toHaveTextContent('1/3')
		await expect(body.getByText(ja.stageSetup.ios.step1)).toBeVisible()
		await expect(states(canvasElement)).toEqual(['current', 'off', 'off'])
		// The arrow points at the share button: the bottom toolbar on iPhone.
		await expect(
			canvasElement.ownerDocument.querySelector('.stage-setup-arrow'),
		).not.toBeNull()

		await userEvent.click(body.getByTestId('stage-setup-next'))
		await transitionsEnded(canvasElement.ownerDocument.body)
		await expect(counter).toHaveTextContent('2/3')
		await expect(body.getByText(ja.stageSetup.ios.step2)).toBeVisible()
		await expect(states(canvasElement)).toEqual(['on', 'current', 'off'])
		// Every press ticks: the tap sound and the haptic go through the services.
		await expect(iphone.audio.playTap).toHaveBeenCalledTimes(1)
		await expect(iphone.haptic.tap).toHaveBeenCalledTimes(1)
		// Only the first step has the arrow.
		await expect(
			canvasElement.ownerDocument.querySelector('.stage-setup-arrow'),
		).toBeNull()

		// A tap while the lights still change has closed the browser connection of
		// the test run (reproduced locally); the next tap waits for them to rest.
		await userEvent.click(body.getByTestId('stage-setup-next'))
		await transitionsEnded(canvasElement.ownerDocument.body)
		await expect(counter).toHaveTextContent('3/3')
		await expect(body.getByText(ja.stageSetup.ios.step3)).toBeVisible()
		await expect(states(canvasElement)).toEqual(['on', 'on', 'current'])
		await expect(body.getByTestId('stage-setup-done')).toHaveTextContent(
			ja.stageSetup.done,
		)
		// Enabled once the light has settled, not on the tap that replaced 「次へ」.
		await waitFor(() =>
			expect(body.getByTestId('stage-setup-done')).toBeEnabled(),
		)
		// The last action's effect (recording the install and closing the guide)
		// is a unit test of the guide's view model: closing the sheet by a tap
		// that follows a flare has made the browser connection of the test run
		// close intermittently.
		closeSheetsAfterTest()
	},
} satisfies Story

/** The glow and the flare, or the plain fade, that the viewer's preference gives. */
export const LightsFollowMotionPreference = {
	tags: ['reduced-motion'],
	render: story(false).render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/home-screen-install "Reduced motion"
		const body = await openGuide(canvasElement)
		const [first] = lights(canvasElement)
		await expect(first.dataset.state).toBe('current')
		const style = getComputedStyle(first)
		await expect(style.boxShadow).not.toBe('none')

		await userEvent.click(body.getByTestId('stage-setup-next'))
		await expect(first.dataset.state).toBe('on')
		if (reduced()) {
			// A fade of at most 100 ms, no flare.
			await expect(first.dataset.flare).toBe('true')
			await expect(getComputedStyle(first).animationName).toBe('none')
			await expect(getComputedStyle(first).transitionDuration).toBe('0.1s')
			await expect(
				canvasElement.ownerDocument.querySelector('.stage-setup-arrow'),
			).toBeNull()
		} else {
			await expect(getComputedStyle(first).animationName).toBe(
				'stage-light-flare',
			)
		}
		closeSheetsAfterTest()
	},
} satisfies Story

const other = story(false)

/** Another browser: the menu button's steps, no arrow. */
export const GuideOnAnotherBrowser = {
	render: other.render,
	play: async ({ canvasElement }) => {
		const body = await openGuide(canvasElement)
		await expect(body.getByText(ja.stageSetup.other.step1)).toBeVisible()
		await expect(
			canvasElement.ownerDocument.querySelector('.stage-setup-arrow'),
		).toBeNull()
		// The sheet slides in; its controls are tappable once it has settled.
		await waitFor(() => expectTargets(body.getByTestId('stage-setup-guide')))

		// @spec components/infrastructure/fan/web/global/home-screen-install "Steps on a browser other than Safari on iOS"
		const steps = [
			'メニュー ⋮ をタップ',
			'「ホーム画面に追加」を選ぶ',
			'「追加」をタップして準備完了！',
		]
		for (const [index, text] of steps.entries()) {
			if (index > 0) {
				await userEvent.click(body.getByTestId('stage-setup-next'))
				// The next tap, and the read below, wait for the lights to rest.
				await transitionsEnded(canvasElement.ownerDocument.body)
			}
			await expect(body.getByTestId('stage-setup-step')).toHaveTextContent(text)
			await expect(states(canvasElement)[index]).toBe('current')
			await expect(
				getComputedStyle(lights(canvasElement)[index]).boxShadow,
			).not.toBe('none')
		}
		closeSheetsAfterTest()
	},
} satisfies Story

const fit = story(true)

/** The guide at the phone widths in both languages, its texts whole. */
export const FitsEveryPhoneWidthAndLanguage = {
	render: fit.render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/home-screen-install "English"
		await openGuide(canvasElement)
		const host = canvasElement.querySelector<HTMLElement>('stage-setup-guide')
		if (!host) throw new Error('no guide')
		await atEveryPhoneWidthAndLanguage(host, async (language) => {
			const t = language === 'en' ? en.stageSetup : ja.stageSetup
			const lead = host.querySelector<HTMLElement>('.stage-setup-lead')
			const step = host.querySelector<HTMLElement>('.stage-setup-text')
			if (!lead || !step) throw new Error('no texts')
			await expect(lead.textContent).toBe(t.lead)
			await expect(step.textContent).toBe(t.ios.step1)
			for (const el of [lead, step]) {
				await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)
			}
		})
		closeSheetsAfterTest()
	},
} satisfies Story
