import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { expectAriaTree } from '../../../.storybook/aria'
import {
	composite,
	contrast,
	resolveColor,
	WCAG_AA,
} from '../../../.storybook/contrast'
import { findOverflow } from '../../../.storybook/fits-screen'
import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { expectScreenshot } from '../../../.storybook/screenshot'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import type { AccountCause, FailureCause } from '../../failure/failure-cause'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { StatePlaceholder } from '../state-placeholder/state-placeholder'
import { PageError } from './page-error'

type Cause = FailureCause | AccountCause

const signedIn = Registration.instance(IAuthService, { isAuthenticated: true })

const meta = {
	title: 'Components/PageError',
	component: PageError,
	argTypes: {
		cause: {
			control: 'select',
			options: [
				'offline',
				'tooMany',
				'noAnswer',
				'service',
				'accountTaken',
				'accountRemoved',
			] satisfies Cause[],
			description:
				'Why the content could not be read: it chooses the picture and the copy.',
		},
		part: {
			control: 'boolean',
			description: 'The smaller form, a card, for a part of a screen.',
		},
		heading: {
			control: 'text',
			description:
				"A title of the screen's own, already translated, where no content failed to load.",
		},
		message: {
			control: 'text',
			description:
				"Text of the screen's own, already translated. The error's own text is never shown.",
		},
	},
} satisfies Meta<typeof PageError>

export default meta
type Story = StoryObj<typeof meta>

interface Setup {
	cause: Cause
	part?: boolean
}

/**
 * The page error as a screen holds it, or as a section of Settings does. In
 * Japanese, as the app's document says: its lines break between phrases.
 */
function setup({ cause, part = false }: Setup, retryAction: () => unknown) {
	return defineAureliaStory({
		template: `
			<div lang="ja" style="padding-inline: ${part ? '1rem' : '0'}">
				<page-error cause.bind="cause" part.bind="part" retry-action.bind="retryAction"></page-error>
			</div>`,
		props: { cause, part, retryAction },
		register: [PageError, BusyOnClickCustomAttribute],
		items: [signedIn],
	})
}

const box = (el: Element) => el.getBoundingClientRect()
const middle = (el: Element) => box(el).left + box(el).width / 2

function partsOf(canvasElement: HTMLElement) {
	const canvas = within(canvasElement)
	const picture = canvasElement.querySelector('failure-illustration')
	if (!picture) throw new Error('no picture')
	return {
		picture,
		text: canvas.getByRole('alert'),
		title: canvas.getByRole('heading'),
		button: canvas.getByRole('button', { name: ja.failure.retry }),
	}
}

/** Waits until the page error stands still, as the fan reads it. */
async function arrived(canvasElement: HTMLElement): Promise<void> {
	await waitFor(() => partsOf(canvasElement))
	await transitionsEnded(canvasElement)
}

/** Title and text reach 4.5:1, and nothing is cut off, on every phone. */
async function expectReadable(canvasElement: HTMLElement): Promise<void> {
	const { text, picture } = partsOf(canvasElement)
	const surface = composite(
		resolveColor(canvasElement, 'var(--md-sys-color-surface)'),
	)
	for (const el of text.children) {
		await expect(
			contrast(composite(getComputedStyle(el).color), surface),
		).toBeGreaterThanOrEqual(WCAG_AA)
	}
	// The lines of the picture, a graphic: 3:1 (WCAG 2.2, 1.4.11).
	await expect(
		contrast(composite(getComputedStyle(picture).color), surface),
	).toBeGreaterThanOrEqual(3)
	await atEveryPhoneWidthAndLanguage(
		canvasElement.querySelector('page-error') as HTMLElement,
		async () => {
			await expect(findOverflow()).toEqual([])
		},
	)
}

/** One cause as a whole screen shows it. */
function asPage(cause: Cause): Story {
	return {
		render: () => setup({ cause }, fn()),
		play: async ({ canvasElement }) => {
			await arrived(canvasElement)
			const { picture, text, title, button } = partsOf(canvasElement)
			// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
			await expect(title).toHaveTextContent(ja.failure[cause].title)
			for (const part of [picture, title, button]) {
				await expect(
					Math.abs(middle(part) - middle(canvasElement)),
				).toBeLessThanOrEqual(1)
			}
			await expect(box(picture).bottom).toBeLessThanOrEqual(box(title).top)
			await expect(box(button).top).toBeGreaterThan(box(text).bottom)
			await expect(box(picture).width).toBe(144)
			await expect(box(picture).height).toBe(112)

			// @spec components/infrastructure/fan/web/global/ui-primitives "What a screen reader says"
			// The picture and the button are not part of what is announced.
			await expect(text.textContent?.replace(/\s/g, '')).toBe(
				`${ja.failure[cause].title}${ja.failure[cause].body}`.replace(
					/\s/g,
					'',
				),
			)
			await expect(text.contains(button)).toBe(false)
			await expect(picture.getAttribute('aria-hidden')).toBe('true')

			await expectReadable(canvasElement)
			await atWidth(360, async () => {
				await expectScreenshot(canvasElement, `page-error-${cause}`)
			})
		},
	}
}

/** One cause as a part of a screen shows it, such as a section of Settings. */
function asPart(cause: Cause): Story {
	return {
		render: () => setup({ cause, part: true }, fn()),
		play: async ({ canvasElement }) => {
			await arrived(canvasElement)
			// @spec components/infrastructure/fan/web/global/ui-primitives "A section of Settings"
			await atWidth(360, async () => {
				const { picture, text, button } = partsOf(canvasElement)
				const card = picture.parentElement
				if (!card) throw new Error('no card')
				await expect(box(card).width).toBe(360 - 2 * 16)
				await expect(box(picture).width).toBe(88)
				await expect(Math.round(box(picture).height)).toBe(68)
				await expect(box(text).left).toBeGreaterThan(box(picture).right)
				await expect(box(button).left).toBe(box(text).left)
				await expectScreenshot(canvasElement, `page-error-part-${cause}`)
			})
			await expectReadable(canvasElement)
		},
	}
}

/** The hue the picture is drawn in. */
function toneOf(canvasElement: HTMLElement): string {
	const { picture } = partsOf(canvasElement)
	return getComputedStyle(picture).getPropertyValue('--_hue').trim()
}

const offline = asPage('offline')
/** No connection: an unplugged cable, in blue. */
export const Offline = {
	...offline,
	play: async (context) => {
		await offline.play?.(context)
		// @spec components/infrastructure/fan/web/global/ui-primitives "Without a connection"
		const { canvasElement } = context
		await expect(resolveColor(canvasElement, toneOf(canvasElement))).toBe(
			resolveColor(canvasElement, 'var(--color-brand-secondary)'),
		)
	},
} satisfies Story

/** The fan did much in a short time: a level meter. */
export const TooMany = asPage('tooMany')

/** No answer from the server: signal bars. */
export const NoAnswer = asPage('noAnswer')

/** The service failed: a stage light that is out. */
export const Service = asPage('service')

/** On a wide window the column stays as narrow as its text reads well. */
export const WideWindow = {
	render: () => setup({ cause: 'service' }, fn()),
	play: async ({ canvasElement }) => {
		await arrived(canvasElement)
		await atWidth(1280, async () => {
			const { text, button } = partsOf(canvasElement)
			await expect(box(text).width).toBeLessThan(600)
			await expect(
				Math.abs(middle(button) - middle(canvasElement)),
			).toBeLessThanOrEqual(1)
			await expectScreenshot(canvasElement, 'page-error-wide')
		})
	},
} satisfies Story

/** A part of a screen: a card with the picture beside the words. */
export const PartOffline = asPart('offline')
export const PartService = asPart('service')

/** A screen with its own copy and action, in place of the cause's. */
export const HeadingAndAction = {
	globals: { viewport: { value: 'mobile1' } },
	render: () =>
		defineAureliaStory({
			template: `
				<page-error lang="ja" cause="noAnswer" heading="ログインできませんでした" message="ホームからもう一度試してください。">
					<button type="button" class="[ button ] [ state-layer ]" data-variant="outlined">ホームへ</button>
				</page-error>`,
			register: [PageError],
			items: [signedIn],
		}),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() =>
			expect(
				canvas.getByRole('heading', { name: 'ログインできませんでした' }),
			).toBeVisible(),
		)
		await transitionsEnded(canvasElement)
		await expect(canvas.getAllByRole('button')).toHaveLength(1)
		// Only the words are the alert; the action comes after it.
		await expectAriaTree(
			canvasElement.querySelector('page-error') as HTMLElement,
			`
			- alert:
			  - heading "ログインできませんでした" [level=2]
			  - paragraph: ホームからもう一度試してください。
			- button "ホームへ"
		`,
		)
	},
} satisfies Story

/** Nothing to try again and no action: no button, and no room for one. */
export const WithoutAction = {
	render: () =>
		defineAureliaStory({
			template: `<page-error cause="service"></page-error>`,
			register: [PageError],
			items: [signedIn],
		}),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() => expect(canvas.getByRole('alert')).toBeVisible())
		await expect(canvas.queryByRole('button')).not.toBeInTheDocument()
		await expect(
			canvasElement.querySelector('.page-error-action')?.getClientRects(),
		).toHaveLength(0)
	},
} satisfies Story

/** A retry that fails: the line with the time appears and nothing moves. */
export const TriedAgain = {
	render: () =>
		setup({ cause: 'service' }, async () => {
			throw new Error('still down')
		}),
	play: async ({ canvasElement }) => {
		await arrived(canvasElement)
		await atWidth(360, async () => {
			const { button } = partsOf(canvasElement)
			const before = box(button)
			await userEvent.click(button)
			const tried = await within(canvasElement).findByRole('status')
			await waitFor(() => expect(tried).toHaveTextContent(/\d\d:\d\d/))
			await waitFor(() => expect(button).not.toHaveAttribute('data-busy'))
			await expect(box(button).top).toBe(before.top)
			await expect(box(button).width).toBe(before.width)
			await expect(box(tried).top).toBeGreaterThan(box(button).bottom)
		})
	},
} satisfies Story

/**
 * A screen whose skeleton gives way to the page error, one fade after the
 * other, also when it stands in the list of the content, as on the Concerts view
 * of Discovery. The fades are read while they run, each held so no frame is missed.
 */
export const SkeletonGivesWay = {
	tags: ['reduced-motion'],
	render: () =>
		defineAureliaStory({
			template: `
				<button type="button" click.trigger="failed = true">Fail</button>
				<div style="position: relative">
					<state-placeholder if.bind="!failed" loading.bind="true"></state-placeholder>
					<ol><li><page-error if.bind="failed" cause="service"></page-error></li></ol>
				</div>`,
			props: { failed: false },
			register: [PageError, StatePlaceholder],
			items: [signedIn],
		}),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const skeleton = await waitFor(() => {
			const el = canvasElement.querySelector('state-placeholder')
			if (!el) throw new Error('no skeleton')
			return el
		})
		const stood = box(skeleton)
		await userEvent.click(canvas.getByRole('button', { name: 'Fail' }))

		const fades = await waitFor(() => {
			const leaving = skeleton.getAnimations()[0]
			const arriving = canvasElement
				.querySelector('.page-error')
				?.getAnimations()[0]
			if (!leaving || !arriving) throw new Error('no fades')
			return { leaving, arriving }
		})
		for (const fade of Object.values(fades)) fade.pause()

		// @spec components/infrastructure/fan/web/global/ui-primitives "A load fails"
		// @spec components/infrastructure/fan/web/global/ui-primitives "Reduced motion"
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		const out = fades.leaving.effect?.getComputedTiming()
		const into = fades.arriving.effect?.getComputedTiming()
		await expect(out?.duration).toBe(reduced ? 100 : 150)
		await expect(into?.duration).toBe(reduced ? 100 : 250)
		// The page error waits until the skeleton has gone.
		await expect(into?.delay).toBe(out?.duration)
		for (const fade of Object.values(fades)) {
			const frames = (fade.effect as KeyframeEffect).getKeyframes()
			await expect(frames.every((f) => 'opacity' in f)).toBe(true)
			await expect(frames.some((f) => 'transform' in f)).toBe(false)
		}
		await expect(box(skeleton).top).toBeCloseTo(stood.top, 0)
		await expect(box(skeleton).left).toBeCloseTo(stood.left, 0)

		for (const fade of Object.values(fades)) fade.play()
		await waitFor(() => expect(skeleton.isConnected).toBe(false))
		await transitionsEnded(canvasElement)
	},
} satisfies Story
