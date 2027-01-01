import { I18N } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, customElement, Registration, resolve } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import {
	composite,
	contrast,
	resolveColor,
	WCAG_AA,
} from '../../../.storybook/contrast'
import { nextPaint } from '../../../.storybook/motion'
import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { scrollEnded } from '../../../.storybook/scroll-ended'
import { expectTargets } from '../../../.storybook/target-size'
import { typefaceOf } from '../../../.storybook/typeface'
import { StorageKeys } from '../../constants/storage-keys'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import en from '../../locales/en/translation.json'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IPromptCardService } from '../../services/prompt-card-service'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { PromptCard } from './prompt-card'

/**
 * The card as a route puts it: a host that asks the real prompt card service
 * which card My Artists opens with and shows it, so closing a card removes
 * it the way the routes do. The services the card service reads are stand-ins.
 */
@customElement({
	name: 'prompt-card-host',
	template: `<prompt-card if.bind="card" kind.bind="card"></prompt-card>
		<p data-testid="row-below">The first artist row</p>`,
	dependencies: [PromptCard],
})
class PromptCardHost {
	private readonly cards = resolve(IPromptCardService)

	public get card() {
		return this.cards.cardFor()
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

/** A card's label, title, description and action in one display language. */
type CardTexts = readonly [string, string, string, string]

/** The card reads these texts in Japanese and in English. */
async function expectTexts(
	root: HTMLElement,
	texts: { ja: CardTexts; en: CardTexts },
): Promise<void> {
	const host = root.querySelector<HTMLElement>('prompt-card-host')
	if (!host) throw new Error('no host')
	const i18n = CustomElement.for(host).container.get(I18N)
	const original = i18n.getLocale()
	try {
		for (const language of ['ja', 'en'] as const) {
			await i18n.setLocale(language)
			await tasksSettled()
			const read = [
				'.prompt-card-label',
				'.prompt-card-title',
				'.prompt-card-description',
				'.prompt-card-action',
			].map((part) => host.querySelector(part)?.textContent)
			await expect(read).toEqual([...texts[language]])
		}
	} finally {
		await i18n.setLocale(original)
		await tasksSettled()
	}
}

/** The label, title and description each reach 4.5:1 against the card. */
async function expectReadableOnCard(card: HTMLElement): Promise<void> {
	const fill = getComputedStyle(card).backgroundColor
	// An opaque card: what is behind it does not count.
	await expect(composite('black', fill)).toEqual(composite('white', fill))
	const behind = composite(fill)
	for (const part of [
		'.prompt-card-label',
		'.prompt-card-title',
		'.prompt-card-description',
	]) {
		const el = card.querySelector<HTMLElement>(part)
		if (!el) throw new Error(`no ${part}`)
		const text = composite(fill, resolveColor(card, getComputedStyle(el).color))
		await expect(
			contrast(text, behind),
			`${part} on the card`,
		).toBeGreaterThanOrEqual(WCAG_AA)
	}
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
		// @spec components/infrastructure/fan/web/global/prompt-card "Close control on a card"
		// An icon button: an icon, no visible words, named 閉じる, and at least
		// 48 × 48 px to touch.
		const close = canvas.getByRole('button', { name: '閉じる' })
		await expect(close).toBeVisible()
		await expect(close.classList).toContain('icon-button')
		await expect(close.querySelector('svg-icon')).not.toBeNull()
		await expect(close.textContent?.trim()).toBe('')
		expectTargets(card, '.prompt-card-close')
		// @spec components/infrastructure/fan/web/global/design-tokens "Smallest brand text on a screen"
		// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
		const title = card.querySelector('.prompt-card-title')
		await expect(typefaceOf(title)).toBe('851 Makapop')
		await expect(getComputedStyle(title as Element).fontSize).toBe('22px')
		// @spec components/infrastructure/fan/web/global/prompt-card "Card text contrast"
		await expectReadableOnCard(card)
		// @spec components/infrastructure/fan/web/global/ui-primitives "Filled button on a prompt card"
		await expectFilledAction(canvasElement)
		// The brand gradient line of global/prompt-card "The prompt card's presentation".
		const before = getComputedStyle(card, '::before')
		await expect(before.height).toBe('2px')
		await expect(before.backgroundImage).toContain('linear-gradient')
		await expect(signUpSpies.capture).toHaveBeenCalledWith(
			'prompt_card.shown',
			{
				kind: 'sign_up',
				screen: 'my_artists',
			},
		)
		// As global/design-tokens "Every control is at least 48 × 48 px to touch" states.
		expectTargets(card)
		// @spec components/infrastructure/fan/web/global/prompt-card "Texts of each prompt card"
		await expectTexts(canvasElement, {
			ja: [
				'LIVE ALERT',
				'新着ライブ通知を受け取ろう！',
				'通知を受け取るアカウントは 30 秒で簡単作成 ✅',
				'Sign Up',
			],
			en: [
				'LIVE ALERT',
				'Get new concert alerts!',
				'Your alert account takes 30 seconds ✅',
				'Sign Up',
			],
		})
	},
} satisfies Story

/** Sign Up starts sign-up with the My Artists prompt as its source. */
export const SignUpStartsSignUp = {
	render: render(signUpSpies),
	play: async ({ canvasElement }) => {
		signUpSpies.signUp.mockClear()
		// @spec components/infrastructure/fan/web/global/prompt-card "Sign up from the My Artists card"
		await userEvent.click(
			within(canvasElement).getByRole('button', { name: 'Sign Up' }),
		)
		await waitFor(() =>
			expect(signUpSpies.signUp).toHaveBeenCalledWith(
				expect.objectContaining({ source: 'my_artists_prompt' }),
			),
		)
	},
} satisfies Story

/** What a card draws around its content, apart from the top edge. */
function frameOf(el: HTMLElement) {
	const s = getComputedStyle(el)
	return {
		fill: s.backgroundColor,
		shadow: s.boxShadow,
		corners: [
			s.borderTopLeftRadius,
			s.borderTopRightRadius,
			s.borderBottomRightRadius,
			s.borderBottomLeftRadius,
		],
		sides: [
			[s.borderRightWidth, s.borderRightStyle, s.borderRightColor],
			[s.borderBottomWidth, s.borderBottomStyle, s.borderBottomColor],
			[s.borderLeftWidth, s.borderLeftStyle, s.borderLeftColor],
		],
	}
}

/**
 * The prompt card beside the outlined card other screens draw: the same card,
 * but for the brand gradient line over its top border.
 */
export const BesideAnOutlinedCard = {
	render: () => {
		localStorage.removeItem(StorageKeys.promptCardsClosed)
		return defineAureliaStory({
			template: `<prompt-card-host></prompt-card-host>
				<section class="[ card ]" data-testid="other-card">
					<h2 class="md-typescale-title-medium">チケットの購入</h2>
				</section>`,
			register: [PromptCardHost, BusyOnClickCustomAttribute],
			items: stand({ guest: true, ios: false }).items,
		})
	},
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Cards on different screens"
		const prompt = canvasElement.querySelector<HTMLElement>('.prompt-card')
		if (!prompt) throw new Error('no prompt card')
		const other = within(canvasElement).getByTestId('other-card')
		await expect(frameOf(prompt)).toEqual(frameOf(other))
		await expect(frameOf(prompt).corners).toEqual(Array(4).fill('12px'))
		await expect(frameOf(prompt).sides[0].slice(0, 2)).toEqual(['1px', 'solid'])
		// The line covers the top border from corner to corner.
		const line = getComputedStyle(prompt, '::before')
		await expect([
			line.content,
			line.top,
			line.left,
			line.right,
			line.height,
		]).toEqual(['""', '-1px', '0px', '0px', '2px'])
		await expect(line.backgroundImage).toContain('linear-gradient')
		await expect(getComputedStyle(other, '::before').content).toBe('none')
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
		// @spec components/infrastructure/fan/web/global/prompt-card "Texts of each prompt card"
		await expectTexts(canvasElement, {
			ja: [
				'GET READY',
				'ワンタップでタイムテーブルへ',
				'ホーム画面に置いておけば、アプリみたいにすぐ開けるよ',
				'Install',
			],
			en: [
				'GET READY',
				'One tap to your timetable',
				'Keep it on your home screen and open it like an app',
				'Install',
			],
		})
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
		// @spec components/infrastructure/fan/web/global/prompt-card "Texts of each prompt card"
		await expectTexts(canvasElement, {
			ja: [
				'GET READY',
				'ホーム画面に置いて、新着ライブを受け取ろう',
				'iPhone ではホーム画面に置くと、新しいライブの通知が届くよ',
				'Install',
			],
			en: [
				'GET READY',
				'Put it on your home screen for alerts',
				"On iPhone, alerts arrive once it's on your home screen",
				'Install',
			],
		})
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
			// @spec components/infrastructure/fan/web/global/prompt-card "Title on two lines"
			// The action stands beside the description, so the card is its
			// padding, the label, the title and two or three lines of text.
			const card = host.querySelector<HTMLElement>(
				'.prompt-card',
			) as HTMLElement
			const lines =
				title.offsetHeight /
				Number.parseFloat(getComputedStyle(title).lineHeight)
			const width = window.innerWidth
			if (language === 'ja' && width >= 360)
				await expect(Math.round(lines), `title lines at ${width}`).toBe(
					width >= 412 ? 1 : 2,
				)
			await expect(
				card.offsetHeight,
				`card at ${width}, ${language}`,
			).toBeLessThanOrEqual(width >= 412 ? 128 : width >= 360 ? 160 : 200)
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
	for (let el = card.parentElement; el && el !== host.parentElement;) {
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
			screen: 'my_artists',
		})
		await expect(closeSpies.capture).toHaveBeenCalledWith(
			'prompt_card.dismissed',
			{ kind: 'sign_up', screen: 'my_artists' },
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
