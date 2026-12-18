import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { customElement, Registration, resolve } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { nextPaint } from '../../../.storybook/motion'
import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { scrollEnded } from '../../../.storybook/scroll-ended'
import { expectTargets } from '../../../.storybook/target-size'
import { StorageKeys } from '../../constants/storage-keys'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import en from '../../locales/en/translation.json'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPromptCardService } from '../../services/prompt-card-service'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { PromptCard } from './prompt-card'

/**
 * The card as a route puts it: a host that asks the real prompt card service
 * which card the Timetable opens with and shows it, so closing a card removes
 * it the way the routes do. The services the card service reads are stand-ins.
 */
@customElement({
	name: 'prompt-card-host',
	template: `<prompt-card if.bind="card" kind.bind="card" screen="timetable"></prompt-card>
		<p data-testid="row-below">The first date row</p>`,
	dependencies: [PromptCard],
})
class PromptCardHost {
	private readonly cards = resolve(IPromptCardService)

	public get card() {
		return this.cards.cardFor('timetable')
	}
}

type Setup = { guest: boolean; ios: boolean }

function stand(setup: Setup) {
	const signUp = fn()
	const startInstall = fn(async () => {})
	const capture = fn()
	const addBreadcrumb = fn()
	return {
		signUp,
		startInstall,
		capture,
		items: [
			Registration.instance(IAuthService, {
				isAuthenticated: !setup.guest,
				signUp,
			}),
			Registration.instance(IOnboardingService, { isCompleted: true }),
			Registration.instance(IPwaInstallService, {
				isOfferedInstalling: !setup.guest,
				isIos: setup.ios,
				startInstall,
			}),
			Registration.instance(IAnalyticsService, { capture }),
			Registration.instance(IErrorBoundaryService, { addBreadcrumb }),
		],
	}
}

const meta = {
	title: 'Components/PromptCard',
	component: PromptCard,
} satisfies Meta<typeof PromptCard>

export default meta
type Story = StoryObj<typeof meta>

/**
 * The card's action is the shared filled button at its standard size: the
 * primary fill, the 40px standard size, 12px corners and the label-large weight.
 */
async function expectFilledAction(root: HTMLElement): Promise<void> {
	const action = root.querySelector<HTMLElement>('.prompt-card-action')
	if (!action) throw new Error('no action')
	const probe = document.createElement('span')
	probe.className = 'md-typescale-label-large'
	probe.style.backgroundColor = 'var(--md-sys-color-primary)'
	root.append(probe)
	const { backgroundColor, fontWeight } = getComputedStyle(probe)
	probe.remove()
	const style = getComputedStyle(action)
	await expect(action.classList).toContain('button')
	await expect(style.backgroundColor).toBe(backgroundColor)
	// The standard size is a 40px minimum: Japanese labels, with the taller
	// line height, make the box a little taller than that.
	await expect(style.minBlockSize).toBe('40px')
	await expect(style.borderTopLeftRadius).toBe('12px')
	await expect(style.fontWeight).toBe(fontWeight)
}

function render(spies: ReturnType<typeof stand>): Story['render'] {
	return () => {
		// The closed cards are kept on the device: each story starts with none.
		localStorage.removeItem(StorageKeys.promptCardsClosed)
		return defineAureliaStory({
			template: '<prompt-card-host></prompt-card-host>',
			register: [PromptCardHost, BusyOnClickCustomAttribute],
			items: spies.items,
		})
	}
}

const signUpSpies = stand({ guest: true, ios: false })

/** A guest's sign-up card at the top of the list, in Japanese. */
export const SignUp = {
	tags: ['reduced-motion'],
	render: render(signUpSpies),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const card = canvasElement.querySelector<HTMLElement>('.prompt-card')
		if (!card) throw new Error('no card')
		// @spec components/infrastructure/fan/web/global/prompt-card "Sign-up card in Japanese"
		await expect(card.textContent).toContain('LIVE ALERT')
		await expect(card.textContent).toContain('新着ライブ通知を受け取ろう！')
		await expect(card.textContent).toContain(
			'通知を受け取るアカウントは 30 秒で簡単作成 ✅',
		)
		await expect(canvas.getByRole('button', { name: 'Sign Up' })).toBeVisible()
		await expect(canvas.getByRole('button', { name: '閉じる' })).toBeVisible()
		// @spec components/infrastructure/fan/web/global/ui-primitives "Filled button on a prompt card"
		await expectFilledAction(canvasElement)
		// @spec components/infrastructure/fan/web/global/prompt-card "The prompt card's presentation"
		const before = getComputedStyle(card, '::before')
		await expect(before.height).toBe('2px')
		await expect(before.backgroundImage).toContain('linear-gradient')
		// @spec components/infrastructure/fan/web/global/prompt-card "Prompt cards are reported"
		await expect(signUpSpies.capture).toHaveBeenCalledWith(
			'prompt_card.shown',
			{
				kind: 'sign_up',
				screen: 'timetable',
			},
		)
		// @spec components/infrastructure/fan/web/global/design-tokens "Every control is at least 48 × 48 px to touch"
		expectTargets(card)
	},
} satisfies Story

/** Sign Up starts sign-up with the Timetable prompt as its source. */
export const SignUpStartsSignUp = {
	render: render(signUpSpies),
	play: async ({ canvasElement }) => {
		signUpSpies.signUp.mockClear()
		// @spec components/infrastructure/fan/web/global/prompt-card "Sign up from the Timetable card"
		await userEvent.click(
			within(canvasElement).getByRole('button', { name: 'Sign Up' }),
		)
		await waitFor(() =>
			expect(signUpSpies.signUp).toHaveBeenCalledWith(
				expect.objectContaining({ source: 'timetable_prompt' }),
			),
		)
	},
} satisfies Story

const androidSpies = stand({ guest: false, ios: false })

/** A signed-in fan on Android: the install card does not mention notifications. */
export const InstallOnAndroid = {
	render: render(androidSpies),
	play: async ({ canvasElement }) => {
		const card = canvasElement.querySelector<HTMLElement>('.prompt-card')
		// @spec components/infrastructure/fan/web/global/prompt-card "Install card on Android"
		await expect(card?.textContent).toContain('ワンタップでタイムテーブルへ')
		await expect(card?.textContent).not.toContain('通知')
		// @spec components/infrastructure/fan/web/global/ui-primitives "Filled button on a prompt card"
		await expectFilledAction(canvasElement)
		androidSpies.startInstall.mockClear()
		// @spec components/infrastructure/fan/web/global/prompt-card "Install from the card on Android"
		await userEvent.click(
			within(canvasElement).getByRole('button', { name: 'Install' }),
		)
		await expect(androidSpies.startInstall).toHaveBeenCalledWith('prompt_card')
	},
} satisfies Story

const iosSpies = stand({ guest: false, ios: true })

/** On iPhone and iPad the install card says alerts need the home screen. */
export const InstallOnIos = {
	render: render(iosSpies),
	play: async ({ canvasElement }) => {
		const card = canvasElement.querySelector<HTMLElement>('.prompt-card')
		await expect(card?.textContent).toContain(
			'ホーム画面に置いて、新着ライブを受け取ろう',
		)
	},
} satisfies Story

/**
 * The card at the phone widths in both languages: the title and the
 * description whole, the action and the close control on screen.
 */
export const FitsEveryPhoneWidthAndLanguage = {
	render: render(stand({ guest: true, ios: false })),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector<HTMLElement>('prompt-card-host')
		if (!host) throw new Error('no host')
		// @spec components/infrastructure/fan/web/global/prompt-card "Card on a 320 px screen"
		await atEveryPhoneWidthAndLanguage(host, async (language) => {
			const t = language === 'en' ? en.promptCard.signUp : ja.promptCard.signUp
			const title = host.querySelector<HTMLElement>('h2')
			const description = host.querySelector<HTMLElement>(
				'.prompt-card-description',
			)
			const action = host.querySelector<HTMLElement>('.prompt-card-action')
			const close = host.querySelector<HTMLElement>('.prompt-card-close')
			if (!title || !description || !action || !close)
				throw new Error('no card')
			// @spec components/infrastructure/fan/web/global/prompt-card "Card stays compact"
			// The action stands beside the description, so from 360 px the card
			// is its padding, the label, the title and two lines of text.
			const card = host.querySelector<HTMLElement>(
				'.prompt-card',
			) as HTMLElement
			await expect(card.offsetHeight).toBeLessThanOrEqual(
				window.innerWidth >= 360 ? 124 : 176,
			)
			await expect(action.getBoundingClientRect().top).toBeLessThan(
				description.getBoundingClientRect().bottom,
			)
			await expect(title.textContent).toBe(t.title)
			await expect(description.textContent).toBe(t.description)
			for (const el of [title, description]) {
				// No ellipsis or clipping: the box holds its whole text.
				await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)
			}
			for (const el of [action, close]) {
				const r = el.getBoundingClientRect()
				await expect(r.left).toBeGreaterThanOrEqual(0)
				await expect(r.right).toBeLessThanOrEqual(window.innerWidth)
			}
		})
	},
} satisfies Story

/**
 * Read while the card is leaving under reduced motion: the only motion is an
 * opacity fade of at most 100 ms, the card is still drawn while it fades (no
 * box around it cuts it off), and the row below is already in its place.
 */
async function expectFadesInPlaceWhileRowsAreUp(
	host: HTMLElement,
	below: HTMLElement,
): Promise<void> {
	const card = host.querySelector<HTMLElement>('.prompt-card')
	if (!card) throw new Error('the card has already gone')
	const animations = host.getAnimations({ subtree: true }) as CSSTransition[]
	await expect(animations.map((a) => a.transitionProperty)).toEqual(['opacity'])
	await expect(
		Number(animations[0].effect?.getComputedTiming().endTime),
	).toBeLessThanOrEqual(100)
	// Held half-way, so that what is read does not depend on the machine.
	animations[0].pause()
	animations[0].currentTime = 50
	const drawn = card.getBoundingClientRect()
	for (let el = card.parentElement; el && el !== host.parentElement; ) {
		const box = el.getBoundingClientRect()
		if (getComputedStyle(el).overflowY !== 'visible') {
			await expect(box.bottom).toBeGreaterThanOrEqual(drawn.bottom)
		}
		el = el.parentElement
	}
	// Its space has closed: the row below starts where the card's box did.
	await expect(below.getBoundingClientRect().top).toBeLessThan(drawn.bottom)
	await expect(host.getBoundingClientRect().height).toBe(0)
	animations[0].play()
}

const closeSpies = stand({ guest: true, ios: false })

/**
 * Closing: the card's controls stop at once, it is reported, the card goes and
 * the row below rises into its place. Tagged `reduced-motion`, so the story
 * runs with motion reduced too and the space closes at once there.
 */
export const Closing = {
	tags: ['reduced-motion'],
	render: render(closeSpies),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const below = canvas.getByTestId('row-below')
		const top = below.getBoundingClientRect().top
		const card = canvasElement.querySelector<HTMLElement>('prompt-card')
		if (!card) throw new Error('no card')
		// A plain click: what follows is read while the card is still leaving.
		canvas.getByRole('button', { name: '閉じる' }).click()
		// @spec components/infrastructure/fan/web/global/prompt-card "Closing the card"
		await waitFor(() => expect(card.inert).toBe(true))
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			// @spec components/infrastructure/fan/web/global/prompt-card "Closing under reduced motion"
			await expectFadesInPlaceWhileRowsAreUp(card, below)
		}
		const settled = below.getBoundingClientRect().top
		// @spec components/infrastructure/fan/web/global/prompt-card "Card shown and closed"
		await expect(closeSpies.capture).toHaveBeenCalledWith('prompt_card.shown', {
			kind: 'sign_up',
			screen: 'timetable',
		})
		await expect(closeSpies.capture).toHaveBeenCalledWith(
			'prompt_card.dismissed',
			{ kind: 'sign_up', screen: 'timetable' },
		)
		await waitFor(() =>
			expect(canvasElement.querySelector('prompt-card')).toBeNull(),
		)
		await expect(
			closeSpies.capture.mock.calls.filter(
				([name]) => name === 'prompt_card.shown',
			),
		).toHaveLength(1)
		await expect(below.getBoundingClientRect().top).toBeLessThan(top)
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			// The row below was already there while the card faded.
			await expect(below.getBoundingClientRect().top).toBe(settled)
		}
		// A closed card stays closed until the fan follows or changes a hype level.
		await expect(localStorage.getItem(StorageKeys.promptCardsClosed)).toBe(
			'["sign_up"]',
		)
	},
} satisfies Story

const scrollSpies = stand({ guest: true, ios: false })

/**
 * The card scrolls out of view and back in a list taller than its frame: the
 * shown event was sent once, when the card was put on the screen.
 */
export const ScrollingDoesNotRepeatTheEvent = {
	render: () => {
		localStorage.removeItem(StorageKeys.promptCardsClosed)
		return defineAureliaStory({
			template: `<div data-testid="scroller" style="overflow-y: auto; block-size: 240px">
				<prompt-card-host></prompt-card-host>
				<div style="block-size: 900px"></div>
			</div>`,
			register: [PromptCardHost, BusyOnClickCustomAttribute],
			items: scrollSpies.items,
		})
	},
	play: async ({ canvasElement }) => {
		const scroller = within(canvasElement).getByTestId('scroller')
		await waitFor(() =>
			expect(canvasElement.querySelector('.prompt-card')).not.toBeNull(),
		)
		const shown = () =>
			scrollSpies.capture.mock.calls.filter(
				([name]) => name === 'prompt_card.shown',
			)
		await expect(shown()).toHaveLength(1)
		// @spec components/infrastructure/fan/web/global/prompt-card "Scrolling does not repeat the event"
		await scrollEnded(scroller, () => {
			scroller.scrollTop = 600
		})
		await scrollEnded(scroller, () => {
			scroller.scrollTop = 0
		})
		await nextPaint()
		await expect(shown()).toHaveLength(1)
	},
} satisfies Story
