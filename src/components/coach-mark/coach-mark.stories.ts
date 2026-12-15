import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { finishMotion, pausableAnimations } from '../../../.storybook/motion'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { CoachMark } from './coach-mark'

const MESSAGE = 'カードをタップして、チケットや会場をチェック'

const meta = {
	title: 'Components/CoachMark',
	component: CoachMark,
	argTypes: {
		message: { control: 'text', description: 'Coaching tip copy.' },
		targetSelector: {
			control: 'text',
			description: 'CSS selector of the element the spotlight highlights.',
		},
	},
	args: {
		message: MESSAGE,
		targetSelector: '#coach-target',
	},
} satisfies Meta<typeof CoachMark>

export default meta
type Story = StoryObj<typeof meta>

/**
 * A page with a fixed on-screen target the coach mark resolves and highlights,
 * and a second control under the dimmed area to show that taps there reach the
 * page. `target` is the target's markup; `host` is extra attributes for the
 * `<coach-mark>` element (e.g. the corner radius a screen gives).
 */
function page({
	target = `<button id="coach-target" type="button"
		style="position: fixed; inset-block-start: 80px; inset-inline-start: 80px;">
		ライブカード
	</button>`,
	host = '',
} = {}): string {
	return `
	<div lang="ja">
		${target}
		<button id="page-under" type="button"
			style="position: fixed; inset-block-start: 320px; inset-inline-start: 24px;">
			ページのボタン
		</button>
		<coach-mark ${host}
			target-selector.bind="targetSelector"
			message.bind="message"
			if.bind="active"
			on-tap.bind="() => active = false"
			on-dismiss.bind="() => active = false">
		</coach-mark>
	</div>
	`
}

const render =
	(template = page()): Story['render'] =>
	(args) =>
		defineAureliaStory({
			template,
			props: { ...args, active: true },
			register: [CoachMark],
		})

/** Wait for the target to resolve; the pulse is cancelled so boxes are exact. */
async function shownSpotlight(root: HTMLElement): Promise<HTMLElement> {
	const spot = await waitFor(() => {
		const el = root.querySelector<HTMLElement>('.visual-spotlight')
		if (!el) throw new Error('spotlight not shown yet')
		return el
	})
	for (const animation of spot.getAnimations()) animation.cancel()
	return spot
}

function byId(root: HTMLElement, id: string): HTMLElement {
	const el = root.querySelector<HTMLElement>(`#${id}`)
	if (!el) throw new Error(`#${id} missing`)
	return el
}

function center(el: Element): { x: number; y: number } {
	const r = el.getBoundingClientRect()
	return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** The element a real tap at the centre of `el` would land on. */
function hitAt(el: Element): Element | null {
	const { x, y } = center(el)
	return document.elementFromPoint(x, y)
}

// Active: the spotlight overlay and its tooltip render once the target resolves.
export const Active = {
	render: render(),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		// @spec components/infrastructure/fan/web/global/coach-mark "Spotlight renders for active coach mark"
		await shownSpotlight(canvasElement)
		await expect(canvas.getByText(MESSAGE)).toBeInTheDocument()
		await expect(
			canvas.getByRole('tooltip', { name: 'Onboarding tip' }),
		).toBeInTheDocument()
		// @spec components/infrastructure/fan/web/global/coach-mark "A screen reader reads the tip at the target"
		// The target is described by the tip, so a screen reader reads it
		// when it reaches the target.
		await expect(
			byId(canvasElement, 'coach-target'),
		).toHaveAccessibleDescription(MESSAGE)
	},
} satisfies Story

/**
 * The overlay is hidden and no longer rendered. It stays in the DOM so it can
 * fade out, then `display: none` takes it away, so nothing of it is reachable.
 */
function overlayIsGone(canvasElement: HTMLElement): boolean {
	const overlay = canvasElement.querySelector<HTMLElement>(
		'.coach-mark-overlay',
	)
	return (
		!overlay || (overlay.hidden && getComputedStyle(overlay).display === 'none')
	)
}

// The dim layer: the shared scrim everywhere but a rounded cutout over the
// target, which glows as a guide moment's target does; it never takes a tap.
export const Spotlight = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Spotlight renders with rounded cutout over target"
		const spot = await shownSpotlight(canvasElement)
		const style = getComputedStyle(spot)
		// The dim is a 100vmax spread of the 32% scrim around the cutout…
		await expect(style.boxShadow).toMatch(/0\.32\)/)
		await expect(style.boxShadow).not.toMatch(/inset/)
		// …so inside the cutout nothing is painted over the target…
		await expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)')
		// …and its corners are rounded.
		await expect(style.borderTopLeftRadius).toBe('12px')
		// The target glows with the guide pointer's glow, in the same shape.
		const glow = canvasElement.querySelector(
			'.target-interceptor',
		) as HTMLElement
		await expect(getComputedStyle(glow).animationName).toBe('guide-pulse')
		await expect(getComputedStyle(glow).borderTopLeftRadius).toBe('12px')
		// A tap on the dimmed area lands on the page element beneath it.
		const under = byId(canvasElement, 'page-under')
		await expect(hitAt(under)).toBe(under)
	},
} satisfies Story

// The screen gives the corner radius for its target; none given → 12px.
export const CircularTarget = {
	render: render(page({ host: 'style="--spotlight-radius: 50%"' })),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Spotlight shape adapts per step"
		const spot = await shownSpotlight(canvasElement)
		await expect(getComputedStyle(spot).borderTopLeftRadius).toBe('50%')
		await expect(getComputedStyle(spot).borderBottomRightRadius).toBe('50%')
	},
} satisfies Story

export const CutoutPadding = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Spotlight cutout has padding around target"
		const spot = (await shownSpotlight(canvasElement)).getBoundingClientRect()
		const target = byId(canvasElement, 'coach-target').getBoundingClientRect()
		await expect(spot.left).toBeCloseTo(target.left - 8, 0)
		await expect(spot.top).toBeCloseTo(target.top - 8, 0)
		await expect(spot.right).toBeCloseTo(target.right + 8, 0)
		await expect(spot.bottom).toBeCloseTo(target.bottom + 8, 0)
	},
} satisfies Story

/**
 * Waits until the overlay has gone: hidden first (the binding that hides it
 * runs a task after the tap, and until then it has no animations to wait for),
 * then its fade has ended on the animation's own `finished`, then it is no
 * longer rendered. A timer-bound wait cannot survive a main-thread stall; this
 * does, and its bounds only end a wait that cannot succeed.
 */
async function overlayGone(canvasElement: HTMLElement): Promise<void> {
	const overlay = canvasElement.querySelector<HTMLElement>(
		'.coach-mark-overlay',
	)
	if (overlay) {
		await waitFor(() => expect(overlay.hidden).toBe(true), { timeout: 10_000 })
		await transitionsEnded(overlay)
	}
	await expect(overlayIsGone(canvasElement)).toBe(true)
}

// A highlighted link: the tap lands on the coach mark's interceptor, which
// performs the link's own navigation and closes the coach mark.
export const LinkTarget = {
	render: render(
		page({
			target: `<a id="coach-target" href="#coach-link-followed"
				style="position: fixed; inset-block-start: 80px; inset-inline-start: 80px;">
				ホーム
			</a>`,
		}),
	),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Nav tab tap through spotlight delegates to href"
		await shownSpotlight(canvasElement)
		const link = byId(canvasElement, 'coach-target')
		const hit = hitAt(link)
		await expect(hit).toHaveClass('target-interceptor')
		// Navigating the test frame would end the run, so a last window listener
		// records what the browser was about to do and then stops it: a click
		// on the link whose default action (following the href) nobody cancelled
		// is exactly what a direct tap on the link produces.
		const clicks: { target: EventTarget | null; navigates: boolean }[] = []
		const record = (e: MouseEvent): void => {
			clicks.push({ target: e.target, navigates: !e.defaultPrevented })
			e.preventDefault()
		}
		window.addEventListener('click', record)
		try {
			await userEvent.click(hit as Element)
		} finally {
			window.removeEventListener('click', record)
		}
		await expect(clicks.filter((c) => c.target === link)).toEqual([
			{ target: link, navigates: true },
		])
		await overlayGone(canvasElement)
	},
} satisfies Story

export const OutsideTap = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Off-target tap light-dismisses without blocking the page"
		await shownSpotlight(canvasElement)
		const rootOverflow = getComputedStyle(document.documentElement).overflow
		const bodyOverflow = getComputedStyle(document.body).overflow
		const under = byId(canvasElement, 'page-under')
		let pageTaps = 0
		under.addEventListener('click', () => {
			pageTaps++
		})
		// The tap lands on the page control beneath the dim, not on the overlay.
		await expect(hitAt(under)).toBe(under)
		await userEvent.click(under)
		await expect(pageTaps).toBe(1)
		// It goes by fading out (hidden and inert at once), then is removed.
		const overlay = canvasElement.querySelector<HTMLElement>(
			'.coach-mark-overlay',
		)
		await waitFor(() => expect(overlay?.hidden).toBe(true), {
			timeout: 10_000,
		})
		await expect(overlay?.inert).toBe(true)
		await expect(
			getComputedStyle(overlay as HTMLElement).transitionProperty,
		).toContain('opacity')
		await overlayGone(canvasElement)
		// The coach mark never touched page scrolling.
		await expect(getComputedStyle(document.documentElement).overflow).toBe(
			rootOverflow,
		)
		await expect(getComputedStyle(document.body).overflow).toBe(bodyOverflow)
	},
} satisfies Story

/**
 * A tap outside dismisses the coach mark with a fade: the overlay is inert at
 * once and fades out over 200 ms with the spotlight's cut-out still around the
 * target, then it is not rendered.
 */
export const TapOutsideFades = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "A tap outside dismisses the coach mark with a fade"
		const spot = await shownSpotlight(canvasElement)
		const overlay = canvasElement.querySelector(
			'.coach-mark-overlay',
		) as HTMLElement
		const target = byId(canvasElement, 'coach-target')
		await transitionsEnded(overlay)
		// The fade is caught in the microtask after the binding hides the
		// overlay: no frame has run, so however loaded the runner is, it has not
		// played out. Polling after a frame missed it when that frame took longer
		// than the fade. The `display` transition is paused too: running out, it
		// would take the overlay out of rendering.
		const hiding = new Promise<Animation[]>((resolve) => {
			const observer = new MutationObserver(() => {
				observer.disconnect()
				const started = pausableAnimations(overlay)
				for (const a of started) a.pause()
				resolve(started)
			})
			observer.observe(overlay, { attributeFilter: ['hidden'] })
		})
		// The tap's first event.
		byId(canvasElement, 'page-under').dispatchEvent(
			new PointerEvent('pointerdown', { bubbles: true }),
		)
		const fade = (await hiding).filter(
			(a) =>
				a instanceof CSSTransition &&
				a.transitionProperty === 'opacity' &&
				a.effect?.target === overlay,
		)
		await expect(fade).toHaveLength(1)
		// Halfway through, to read the fade in progress.
		fade[0].currentTime = 100
		await expect(overlay.hidden).toBe(true)
		await expect(overlay.inert).toBe(true)
		await expect(Number(fade[0].effect?.getComputedTiming().duration)).toBe(200)
		// The cut-out is still around the target while it fades.
		const around = spot.getBoundingClientRect()
		const t = target.getBoundingClientRect()
		await expect(around.left).toBeLessThan(t.left)
		await expect(around.right).toBeGreaterThan(t.right)
		await expect(getComputedStyle(spot).boxShadow).toMatch(/0\.32\)/)
		// Fading out, towards nothing.
		await expect(getComputedStyle(overlay).opacity).not.toBe('1')
		finishMotion(pausableAnimations(overlay))
		await overlayGone(canvasElement)
	},
} satisfies Story

// While shown, the page around the target stays interactive and scrollable.
export const NonBlocking = {
	render: render(
		page({
			target: `<button id="coach-target" type="button"
				style="position: fixed; inset-block-start: 80px; inset-inline-start: 80px;">
				ライブカード
			</button>
			<div id="page-scroll" tabindex="0" aria-label="スクロール領域"
				style="position: fixed; inset-block-start: 400px; inset-inline-start: 24px; inline-size: 160px; block-size: 80px; overflow: auto;">
				<div style="block-size: 400px;">長いページ</div>
			</div>`,
		}),
	),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Coach mark does not block the rest of the page"
		const rootBefore = getComputedStyle(document.documentElement).overflow
		const bodyBefore = getComputedStyle(document.body).overflow
		const spot = await shownSpotlight(canvasElement)
		const overlay = canvasElement.querySelector('.coach-mark-overlay')
		await expect(getComputedStyle(overlay as Element).pointerEvents).toBe(
			'none',
		)
		await expect(getComputedStyle(spot).pointerEvents).toBe('none')
		// Controls outside the target receive the tap…
		const under = byId(canvasElement, 'page-under')
		await expect(hitAt(under)).toBe(under)
		// …and so does a scroll area, so a swipe or wheel there scrolls it.
		const scroller = byId(canvasElement, 'page-scroll')
		await expect(scroller.contains(hitAt(scroller))).toBe(true)
		// Page scroll is not locked while the coach mark is shown.
		await expect(getComputedStyle(document.documentElement).overflow).toBe(
			rootBefore,
		)
		await expect(getComputedStyle(document.body).overflow).toBe(bodyBefore)
	},
} satisfies Story

export const MessageBelowTarget = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Tooltip appears below target"
		await shownSpotlight(canvasElement)
		const tip = within(canvasElement)
			.getByRole('tooltip')
			.getBoundingClientRect()
		const target = byId(canvasElement, 'coach-target').getBoundingClientRect()
		await expect(tip.top).toBeGreaterThanOrEqual(target.bottom - 0.5)
		await expect(tip.top - target.bottom).toBeLessThan(32)
		// Horizontally it sits under the target, not off to one side.
		await expect(tip.left).toBeLessThan(target.right)
		await expect(tip.right).toBeGreaterThan(target.left)
	},
} satisfies Story

/**
 * A target at the left and at the right edge of a 320 px phone: the tip stays
 * inside the screen, at least 8 px from either edge, instead of being cut.
 */
const edgeTarget = (side: 'left' | 'right') =>
	render(
		page({
			target: `<button id="coach-target" type="button"
				style="position: fixed; inset-block-start: 80px; inset-inline-${side === 'left' ? 'start' : 'end'}: 16px;">
				TL
			</button>`,
		}),
	)

const expectTipInside = async (canvasElement: HTMLElement) => {
	// @spec components/infrastructure/fan/web/global/coach-mark "The tip stays on screen at an edge"
	await shownSpotlight(canvasElement)
	const tip = within(canvasElement).getByRole('tooltip').getBoundingClientRect()
	await expect(tip.left).toBeGreaterThanOrEqual(8 - 0.5)
	await expect(tip.right).toBeLessThanOrEqual(innerWidth - 8 + 0.5)
}

export const MessageAtLeftEdge = {
	globals: { viewport: { value: 'mobile1' } },
	render: edgeTarget('left'),
	play: async ({ canvasElement }) => expectTipInside(canvasElement),
} satisfies Story

export const MessageAtRightEdge = {
	globals: { viewport: { value: 'mobile1' } },
	render: edgeTarget('right'),
	play: async ({ canvasElement }) => expectTipInside(canvasElement),
} satisfies Story

// A target at the bottom of the viewport leaves no room below it.
export const MessageAboveTarget = {
	render: render(
		page({
			target: `<button id="coach-target" type="button"
				style="position: fixed; inset-block-end: 16px; inset-inline-start: 80px;">
				ライブカード
			</button>`,
		}),
	),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Message flips above the target"
		await shownSpotlight(canvasElement)
		const tip = within(canvasElement)
			.getByRole('tooltip')
			.getBoundingClientRect()
		const target = byId(canvasElement, 'coach-target').getBoundingClientRect()
		await expect(tip.bottom).toBeLessThanOrEqual(target.top + 0.5)
		await expect(target.top - tip.bottom).toBeLessThan(32)
		await expect(tip.left).toBeLessThan(target.right)
		await expect(tip.right).toBeGreaterThan(target.left)
	},
} satisfies Story

export const MessageTreatment = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "The tip is drawn as the guide line is"
		await shownSpotlight(canvasElement)
		const tooltip = within(canvasElement).getByRole('tooltip')
		const text = within(canvasElement).getByText(MESSAGE)
		const tip = getComputedStyle(tooltip)
		const probe = document.createElement('span')
		probe.style.background = 'var(--md-sys-color-surface-container-high)'
		probe.style.borderTop = '1px solid var(--md-sys-color-tertiary)'
		canvasElement.append(probe)
		const expected = getComputedStyle(probe)
		await expect(tip.backgroundColor).toBe(expected.backgroundColor)
		await expect(tip.borderTopColor).toBe(expected.borderTopColor)
		await expect(tip.borderTopLeftRadius).toBe('16px')
		probe.remove()
		// The app's base UI font, at most 320px wide.
		await expect(getComputedStyle(text).fontFamily).toBe(
			getComputedStyle(document.body).fontFamily,
		)
		await expect(tooltip.getBoundingClientRect().width).toBeLessThanOrEqual(320)
	},
} satisfies Story

export const JapanesePhraseBreak = {
	render: render(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/coach-mark "Japanese message breaks at phrase boundaries"
		await shownSpotlight(canvasElement)
		const text = within(canvasElement).getByText(MESSAGE)
		// A width of 11.5 characters: breaking by characters alone would end the
		// first line at 「チ」 and split 「チケット」 (index 10–13).
		text.style.inlineSize = '11.5em'
		const node = text.firstChild as Text
		const content = node.data
		const lineOf = (i: number): number => {
			const range = document.createRange()
			range.setStart(node, i)
			range.setEnd(node, i + 1)
			return Math.round(range.getBoundingClientRect().top)
		}
		const first = content.indexOf(MESSAGE[0])
		const last = first + MESSAGE.length - 1
		// The message does wrap onto two lines at this width…
		await expect(lineOf(last)).toBeGreaterThan(lineOf(first))
		// …and 「チケット」 stays on one of them.
		const word = content.indexOf('チケット')
		const lines = new Set(
			Array.from({ length: 'チケット'.length }, (_, k) => lineOf(word + k)),
		)
		await expect(lines.size).toBe(1)
	},
} satisfies Story
