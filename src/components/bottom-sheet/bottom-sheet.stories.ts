import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import {
	composite,
	contrast,
	luminance,
	resolveColor,
	WCAG_AA,
} from '../../../.storybook/contrast'
import { swipeVertically } from '../../../.storybook/gestures'
import {
	finishMotion,
	nextPaint,
	pausableAnimations,
	seekMotion,
} from '../../../.storybook/motion'
import { watchScrollRest } from '../../../.storybook/scroll-ended'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import { BottomSheet } from './bottom-sheet'

const meta = {
	title: 'Components/BottomSheet',
	component: BottomSheet,
	argTypes: {
		open: { control: 'boolean', description: 'Shows/dismisses the sheet.' },
		dismissable: {
			control: 'boolean',
			description:
				'Whether tapping the dimmed area / pressing Escape closes it.',
		},
		ariaLabel: {
			control: 'text',
			description: 'Accessible name for a sheet without a heading.',
		},
		heading: {
			control: 'text',
			description:
				'Heading below the handle bar; it also names the sheet. Empty for none.',
		},
	},
	args: { open: false, dismissable: true, ariaLabel: '詳細', heading: '' },
} satisfies Meta<typeof BottomSheet>

export default meta
type Story = StoryObj<typeof meta>

const template = `
	<bottom-sheet open.bind="open" dismissable.bind="dismissable" aria-label.bind="ariaLabel" heading.bind="heading">
		<div class="story-content" style="padding: 16px;">
			<p>東京ドーム — 水道橋駅から徒歩5分</p>
			<button type="button">カレンダーに追加</button>
		</div>
	</bottom-sheet>
`

/** Taps the dimmed area and waits for the sheet to report it has closed, so
 * the background is interactive again for the next story. */
async function dismiss(canvasElement: HTMLElement): Promise<void> {
	let closed = false
	canvasElement.addEventListener('sheet-closed', () => {
		closed = true
	})
	await userEvent.click(
		canvasElement.querySelector<HTMLElement>('.dismiss-zone') as HTMLElement,
	)
	await waitFor(() => expect(closed).toBe(true))
}

/** The open sheet's dialog, once it has settled at the bottom of the window. */
async function openSheet(canvasElement: HTMLElement): Promise<HTMLElement> {
	const dialog = canvasElement.querySelector<HTMLElement>('dialog')
	await waitFor(() => expect(dialog?.matches(':popover-open')).toBe(true))
	const body = canvasElement.querySelector<HTMLElement>('.sheet-body')
	await waitFor(() =>
		expect(
			Math.abs(
				(body as HTMLElement).getBoundingClientRect().bottom - innerHeight,
			),
		).toBeLessThan(1),
	)
	// The entry slide has run out, so what follows measures the sheet at rest.
	await transitionsEnded(canvasElement)
	return dialog as HTMLElement
}

// Closed state: the sheet is in the DOM but not shown; nothing is inerted.
export const Closed = {
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: false },
	play: async ({ canvasElement }) => {
		const dialog = canvasElement.querySelector('dialog')
		await expect(dialog).toBeTruthy()
		await expect(dialog?.matches(':popover-open')).toBe(false)
	},
} satisfies Story

// Open → interact → dismiss. The sheet opens (making the background inert),
// projects its content, then the dimmed dismiss zone is tapped, which scrolls it
// closed and emits `sheet-closed`. Closing at the end restores the background so
// the shared browser page stays interactive for the next story (leaving an open
// sheet inerts the test harness and closes the page).
export const OpenThenDismiss = {
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: true, dismissable: true },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(
			canvas.getByText('東京ドーム — 水道橋駅から徒歩5分'),
		).toBeInTheDocument()
		await expect(
			canvas.getByRole('button', { name: 'カレンダーに追加' }),
		).toBeInTheDocument()

		let closed = false
		canvasElement.addEventListener('sheet-closed', () => {
			closed = true
		})
		const dismissZone =
			canvasElement.querySelector<HTMLElement>('.dismiss-zone')
		await expect(dismissZone).toBeTruthy()
		await userEvent.click(dismissZone as HTMLElement)
		await waitFor(() => expect(closed).toBe(true))
	},
} satisfies Story

// The sheet's top corners take the extra-large corner shape (28 px), and only
// the top edge is rounded, also when the page reads right to left. The
// logical properties are what makes that hold for any rounding; a physical
// longhand such as `border-top-left-radius` is rejected by stylelint
// (`property-layout-mappings`). Closes the sheet at the end, as above.
export const RoundedTopCorners = {
	render: (args) =>
		defineAureliaStory({
			template: `<div dir="rtl">${template}</div>`,
			props: args,
			register: [BottomSheet],
		}),
	args: { open: true, dismissable: true },
	play: async ({ canvasElement }) => {
		const body = canvasElement.querySelector<HTMLElement>('.sheet-body')
		await expect(body).toBeTruthy()
		const style = getComputedStyle(body as HTMLElement)
		const extraLarge = getComputedStyle(document.documentElement)
			.getPropertyValue('--md-sys-shape-corner-extra-large')
			.trim()

		// @spec components/infrastructure/fan/web/global/design-tokens "Radius matches component size"
		await expect(extraLarge).toBe('28px')
		await expect(style.borderStartStartRadius).toBe(extraLarge)

		// @spec components/infrastructure/fan/web/global/design-tokens "Directional rounding is RTL-safe"
		await expect(style.direction).toBe('rtl')
		await expect(style.borderTopRightRadius).toBe(extraLarge)
		await expect(style.borderTopLeftRadius).toBe(extraLarge)
		await expect(style.borderBottomRightRadius).toBe('0px')
		await expect(style.borderBottomLeftRadius).toBe('0px')

		let closed = false
		canvasElement.addEventListener('sheet-closed', () => {
			closed = true
		})
		await userEvent.click(
			canvasElement.querySelector<HTMLElement>('.dismiss-zone') as HTMLElement,
		)
		await waitFor(() => expect(closed).toBe(true))
	},
} satisfies Story

// A sheet with a heading: the title-large heading sits right below the 48 px
// handle area, 24 px from both edges, 16 px above the content, and names the
// dialog.
export const WithHeading = {
	tags: ['latin-metrics'],
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: true, heading: '会場アクセス' },
	play: async ({ canvasElement }) => {
		const dialog = await openSheet(canvasElement)
		const canvas = within(canvasElement)
		const heading = canvas.getByRole('heading', { name: '会場アクセス' })
		const handle = canvasElement.querySelector('.handle-bar') as HTMLElement
		const body = canvasElement.querySelector('.sheet-body') as HTMLElement
		const content = canvasElement.querySelector('.story-content') as HTMLElement
		const headingBox = heading.getBoundingClientRect()
		const bodyBox = body.getBoundingClientRect()

		// The type style, the place below the handle area and the name.
		await expect(heading.tagName).toBe('H2')
		await expect(getComputedStyle(heading).fontSize).toBe('22px')
		await expect(getComputedStyle(heading).lineHeight).toBe('28px')
		await expect(
			headingBox.top - handle.getBoundingClientRect().bottom,
		).toBeCloseTo(0, 0)
		await expect(headingBox.left - bodyBox.left).toBeCloseTo(24, 0)
		await expect(canvas.getByRole('dialog', { name: '会場アクセス' })).toBe(
			dialog,
		)
		await expect(dialog.hasAttribute('aria-label')).toBe(false)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Space below the heading"
		await expect(
			content.getBoundingClientRect().top - headingBox.bottom,
		).toBeCloseTo(16, 0)

		await dismiss(canvasElement)
	},
} satisfies Story

// A sheet without a heading: its content starts right below the handle area,
// and the dialog is still named, by its aria-label.
export const WithoutHeading = {
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: true, heading: '', ariaLabel: '会場アクセス' },
	play: async ({ canvasElement }) => {
		const dialog = await openSheet(canvasElement)
		const handle = canvasElement.querySelector('.handle-bar') as HTMLElement
		const content = canvasElement.querySelector('.story-content') as HTMLElement

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Sheet without a heading"
		await expect(canvasElement.querySelector('.sheet-body h2')).toBeNull()
		await expect(
			content.getBoundingClientRect().top -
				handle.getBoundingClientRect().bottom,
		).toBeCloseTo(0, 0)
		await expect(
			within(canvasElement).getByRole('dialog', { name: '会場アクセス' }),
		).toBe(dialog)

		await dismiss(canvasElement)
	},
} satisfies Story

// The Material 3 handle and container: a 32 x 4 px fully rounded handle in
// the on-surface-variant role, centred in a 48 px area, on a sheet body with
// the 28 px top corners, surface-container, level 1 and at most 640 px wide.
export const HandleAndBody = {
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: true, heading: '会場アクセス' },
	play: async ({ canvasElement }) => {
		await openSheet(canvasElement)
		const handleArea = canvasElement.querySelector('.handle-bar') as HTMLElement
		const body = canvasElement.querySelector('.sheet-body') as HTMLElement
		const handle = getComputedStyle(handleArea, '::after')
		const root = getComputedStyle(document.documentElement)
		const role = (name: string) => {
			// A probe resolves the role to the colour the browser computes.
			const probe = document.createElement('span')
			probe.style.color = `var(--md-sys-color-${name})`
			body.append(probe)
			const value = getComputedStyle(probe).color
			probe.remove()
			return value
		}

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The handle"
		await expect(handleArea.getBoundingClientRect().height).toBe(48)
		await expect(handle.width).toBe('32px')
		await expect(handle.height).toBe('4px')
		await expect(handle.borderTopLeftRadius).toBe(
			root.getPropertyValue('--md-sys-shape-corner-full').trim(),
		)
		await expect(handle.backgroundColor).toBe(role('on-surface-variant'))

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Shape and size"
		const style = getComputedStyle(body)
		await expect(body.tagName).toBe('SECTION')
		await expect(style.borderTopLeftRadius).toBe('28px')
		await expect(style.borderTopRightRadius).toBe('28px')
		await expect(style.backgroundColor).toBe(role('surface-container'))
		await expect(style.boxShadow).not.toBe('none')
		await expect(style.boxShadow).toBe(
			(() => {
				const probe = document.createElement('span')
				probe.style.boxShadow = 'var(--md-sys-elevation-level1)'
				body.append(probe)
				const value = getComputedStyle(probe).boxShadow
				probe.remove()
				return value
			})(),
		)
		await expect(style.maxWidth).toBe('640px')
		await expect(style.overflowY).toBe('auto')
		await expect(style.contain).toBe('layout')
		await expect(Number.parseFloat(style.maxHeight)).toBeCloseTo(
			innerHeight * 0.9,
			0,
		)

		await dismiss(canvasElement)
	},
} satisfies Story

// On a window wider than 640 px the sheet stays 640 px wide, centred.
export const WideWindow = {
	render: (args) =>
		defineAureliaStory({ template, props: args, register: [BottomSheet] }),
	args: { open: true, heading: '会場アクセス' },
	play: async ({ canvasElement }) => {
		await atWidth(1024, async () => {
			await openSheet(canvasElement)
			const box = (
				canvasElement.querySelector('.sheet-body') as HTMLElement
			).getBoundingClientRect()
			await expect(box.width).toBe(640)
			await expect(box.left).toBeCloseTo((innerWidth - 640) / 2, 0)
			await dismiss(canvasElement)
		})
	},
} satisfies Story

// ── Behaviour in a real browser ──────────────────────────────────────────────
//
// The stories below drive the sheet through its open/close lifecycle and check
// what Chromium does with it: the Top Layer, scroll snapping, the
// IntersectionObserver that decides a dismiss, inert and focus. A background
// button stands in for the page behind the sheet.

const behaviourTemplate = `
	<button type="button" id="outside" click.trigger="pressed = pressed + 1">背景のボタン</button>
	<output id="pressed">\${pressed}</output>
	<bottom-sheet open.bind="open" dismissable.bind="dismissable" aria-label.bind="ariaLabel" heading.bind="heading">
		<div class="story-content" style="padding: 16px;">
			<p>東京ドーム — 水道橋駅から徒歩5分</p>
			<button type="button" id="first">カレンダーに追加</button>
			<button type="button" id="second">地図を開く</button>
			<button type="button" id="toggle-extra" click.trigger="extra = !extra">道順を切り替える</button>
			<p if.bind="extra" id="extra">会場までの道順</p>
		</div>
	</bottom-sheet>
`

const behaviour: Story['render'] = (args) =>
	defineAureliaStory({
		template: behaviourTemplate,
		props: { ...args, pressed: 0, extra: false },
		register: [BottomSheet],
	})

const vmOf = (root: HTMLElement) =>
	CustomElement.for<BottomSheet>(
		root.querySelector('bottom-sheet') as HTMLElement,
	).viewModel
const dialogOf = (root: HTMLElement) =>
	root.querySelector('dialog') as HTMLDialogElement
const scrollAreaOf = (root: HTMLElement) =>
	root.querySelector('.scroll-area') as HTMLElement
const zoneOf = (root: HTMLElement) =>
	root.querySelector('.dismiss-zone') as HTMLElement
const bodyOf = (root: HTMLElement) =>
	root.querySelector('.sheet-body') as HTMLElement
const outsideOf = (root: HTMLElement) =>
	root.querySelector('#outside') as HTMLButtonElement

/** Counts how often `type` reached `root` (events from the sheet bubble). */
function countEvents(root: HTMLElement, type: string): { n: number } {
	const seen = { n: 0 }
	root.addEventListener(type, () => {
		seen.n += 1
	})
	return seen
}

/**
 * Runs `action` (a scroll) and waits until the sheet's scroll area is at rest
 * again: a paint for the scroll to begin, then the `scrollend` that follows the
 * last `scroll`. An action that moves nothing is at rest at once, so this does
 * not hang on it as a bare `scrollend` wait would.
 */
async function restAfter(area: HTMLElement, action: () => void): Promise<void> {
	const rest = watchScrollRest(area)
	action()
	await nextPaint()
	await waitFor(() => expect(rest.atRest).toBe(true), { timeout: 10_000 })
	rest.stop()
}

/**
 * Resolves once an IntersectionObserver made now has reported where the sheet
 * body is. The browser notifies observers in one rendering step, the earlier
 * ones first, so the sheet's own has then heard of the same position: a dismiss
 * it would take has been taken.
 */
function bodyReported(root: HTMLElement): Promise<void> {
	return new Promise((resolve) => {
		const observer = new IntersectionObserver(() => {
			observer.disconnect()
			resolve()
		})
		observer.observe(bodyOf(root))
	})
}

/** Maximum scrollTop of the sheet's scroll area: the body's height. */
const maxScroll = (area: HTMLElement) => area.scrollHeight - area.clientHeight

/** Jumps the scroll area to `top` with scroll snapping off, so it stays there. */
function jumpTo(area: HTMLElement, top: number): void {
	area.style.scrollSnapType = 'none'
	area.scrollTo({ top, behavior: 'instant' })
}

/** Gives scroll snapping back and settles on the sheet body. */
async function snapBack(area: HTMLElement): Promise<void> {
	await restAfter(area, () => {
		area.style.scrollSnapType = ''
		area.scrollTo({ top: maxScroll(area), behavior: 'instant' })
	})
}

/** The sheet as a user touching it would have it: the first gesture latched. */
function touch(area: HTMLElement): void {
	area.dispatchEvent(new Event('pointerdown'))
}

/**
 * Wraps `hidePopover` so each call records where the sheet body is at that
 * moment: the share of it still in the viewport, and the scroll position.
 */
function watchHide(root: HTMLElement) {
	const dialog = dialogOf(root)
	const original = dialog.hidePopover.bind(dialog)
	const calls: { visible: number; scrollTop: number }[] = []
	dialog.hidePopover = () => {
		const box = bodyOf(root).getBoundingClientRect()
		calls.push({
			// The share of the body still in the viewport.
			visible: Math.max(0, innerHeight - box.top) / box.height,
			scrollTop: scrollAreaOf(root).scrollTop,
		})
		original()
	}
	return calls
}

/** Closes whatever is open and waits until the page is usable again. */
async function finish(root: HTMLElement): Promise<void> {
	const vm = vmOf(root)
	const dialog = dialogOf(root)
	if (dialog.matches(':popover-open')) {
		vm.open = false
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
	}
	await waitFor(() => expect(outsideOf(root).inert).toBe(false))
}

/**
 * Waits until the sheet rests at the bottom and the scroll that put it there
 * has ended: a close started in between would be finished by that old
 * `scrollend`.
 */
async function ready(root: HTMLElement): Promise<HTMLElement> {
	// Watched from the start, so a scroll still going when this is called is
	// seen to end.
	const rest = watchScrollRest(scrollAreaOf(root))
	const dialog = await openSheet(root)
	// The sheet rises into place (a 400 ms keyframe on the scroll area); a
	// busy runner can still be partway through it after a fixed pause.
	await transitionsEnded(dialog)
	// Then the sheet stands at the bottom stop (the snap the end of the keyframe
	// causes) and the scroll that put it there has sent its `scrollend`.
	const area = scrollAreaOf(root)
	await waitFor(
		() => {
			expect(Math.abs(area.scrollTop - maxScroll(area))).toBeLessThan(1)
			expect(rest.atRest).toBe(true)
		},
		{ timeout: 10_000 },
	)
	rest.stop()
	// The observer reports on a rendering step after that. A story that swipes
	// before the report is ignored, as the open's own re-snap is.
	const vm = vmOf(root) as unknown as { settled: boolean }
	await waitFor(() => expect(vm.settled).toBe(true))
	return dialog
}

/** Opens the sheet by its binding and waits until it is ready. */
async function open(root: HTMLElement): Promise<HTMLElement> {
	vmOf(root).open = true
	return ready(root)
}

// The open lifecycle from the parent's side: `open` true shows the popover in
// the Top Layer, makes the page behind inert and moves focus into the sheet,
// where the CSS animation alone leaves the body resting at the bottom; `open`
// false scrolls the sheet to the closed stop and hides the popover only once
// the body has left the viewport.
export const OpenAndCloseByBinding = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const dialog = dialogOf(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const scrolls: unknown[][] = []
		const scrollTo = area.scrollTo.bind(area) as (...a: unknown[]) => void
		area.scrollTo = ((...a: unknown[]) => {
			scrolls.push(a)
			scrollTo(...a)
		}) as typeof area.scrollTo
		const hides = watchHide(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Content in a sheet"
		await expect(dialog.matches(':popover-open')).toBe(false)
		await open(canvasElement)
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await expect(bodyOf(canvasElement).contains(document.activeElement)).toBe(
			true,
		)
		// The body is at the bottom without a scrollTo from the component.
		await expect(scrolls).toHaveLength(0)

		vmOf(canvasElement).open = false
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
		await expect(scrolls[0]).toEqual([expect.objectContaining({ top: 0 })])
		await expect(hides).toHaveLength(1)
		// hidePopover ran only after the body had left the viewport.
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)
		await expect(hides[0].scrollTop).toBeCloseTo(0, 0)
	},
} satisfies Story

// A busy page: the main thread stalls for longer than the quiet period just
// after the close scroll starts. The sheet still hides only once it has left.
export const CloseOnAStalledPage = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const dialog = dialogOf(canvasElement)
		const hides = watchHide(canvasElement)
		await open(canvasElement)

		const area = scrollAreaOf(canvasElement)
		const scrollTo = area.scrollTo.bind(area) as (...a: unknown[]) => void
		area.scrollTo = ((...a: unknown[]) => {
			scrollTo(...a)
			const until = performance.now() + 1700
			while (performance.now() < until);
		}) as typeof area.scrollTo

		vmOf(canvasElement).open = false
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
		// @spec components/infrastructure/fan/web/global/bottom-sheet "Content in a sheet"
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)
	},
} satisfies Story

// The same stall, and a scroll that starts only some frames after it: how soon
// the first `scroll` event comes is up to the browser and the machine. The
// frames before it are not silence enough to hide a sheet still on screen.
export const CloseWhenTheScrollStartsLate = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const dialog = dialogOf(canvasElement)
		const hides = watchHide(canvasElement)
		await open(canvasElement)

		const area = scrollAreaOf(canvasElement)
		const scrollTo = area.scrollTo.bind(area) as (...a: unknown[]) => void
		area.scrollTo = ((...a: unknown[]) => {
			let frames = 6
			const start = () => {
				if (frames-- > 0) requestAnimationFrame(start)
				else scrollTo(...a)
			}
			start()
			const until = performance.now() + 1700
			while (performance.now() < until);
		}) as typeof area.scrollTo

		vmOf(canvasElement).open = false
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
		// @spec components/infrastructure/fan/web/global/bottom-sheet "Content in a sheet"
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)
	},
} satisfies Story

// The sheet's parts and how it is named: a popover="manual" dialog inside the
// host, a scroll container of the window's height with the dismiss zone and the
// body in it, and the backdrop on the popover itself. The dialog element gives
// the dialog role, with no explicit `role` attribute.
export const Structure = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const host = canvasElement.querySelector('bottom-sheet') as HTMLElement
		const area = scrollAreaOf(canvasElement)
		const body = bodyOf(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Content in a sheet"
		await expect(dialog.parentElement).toBe(host)
		await expect(dialog.tagName).toBe('DIALOG')
		await expect(dialog.getAttribute('popover')).toBe('manual')
		await expect(dialog.hasAttribute('role')).toBe(false)
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(
			within(canvasElement).getByRole('dialog', { name: '詳細' }),
		).toBe(dialog)
		await expect(dialog.getAttribute('aria-modal')).toBe('true')
		await expect(dialog.hasAttribute('aria-label')).toBe(true)
		await expect([...dialog.children]).toEqual([area])
		await expect(area.tagName).toBe('DIV')
		// The sheet itself is the `sheet-surface` host, which has no box of its
		// own: `.sheet-body` is laid out and snaps as the scroll area's child.
		const surface = body.parentElement as HTMLElement
		await expect([...area.children]).toEqual([zoneOf(canvasElement), surface])
		await expect(surface.tagName).toBe('SHEET-SURFACE')
		await expect(getComputedStyle(surface).display).toBe('block')
		await expect([...surface.children]).toEqual([body])
		await expect(body.tagName).toBe('SECTION')

		const style = getComputedStyle(area)
		await expect(style.overflowY).toBe('auto')
		await expect(style.scrollSnapType).toBe('y mandatory')
		await expect(style.overscrollBehaviorY).toBe('none')
		await expect(style.overscrollBehaviorX).toBe('none')
		// The window's height, in viewport units: it overflows, so it scrolls.
		await expect(area.getBoundingClientRect().height).toBeCloseTo(
			innerHeight,
			0,
		)
		await expect(area.scrollHeight).toBeGreaterThan(area.clientHeight)
		await expect(getComputedStyle(body).contain).toBe('layout')

		// The backdrop belongs to the popover host.
		const backdrop = getComputedStyle(dialog, '::backdrop')
		await expect(backdrop.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
		await expect(backdrop.backdropFilter).toContain('blur')

		await dismiss(canvasElement)
	},
} satisfies Story

// Open: the page behind is inert and Tab cycles inside the sheet, wrapping at
// both ends, while an inert control cannot take focus.
export const InertAndFocusTrap = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const outside = outsideOf(canvasElement)
		await open(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The page behind"
		await expect(outside.inert).toBe(true)
		outside.focus()
		await expect(document.activeElement).not.toBe(outside)

		// The handle of a dismissable sheet is its first control.
		const first = canvasElement.querySelector('.handle-bar') as HTMLElement
		const last = canvasElement.querySelector('#toggle-extra') as HTMLElement
		first.focus()
		await userEvent.tab({ shift: true })
		await expect(document.activeElement).toBe(last)
		await userEvent.tab()
		await expect(document.activeElement).toBe(first)
		for (const _ of [1, 2, 3, 4]) {
			await userEvent.tab()
			await expect(
				dialogOf(canvasElement).contains(document.activeElement),
			).toBe(true)
		}

		await finish(canvasElement)
		await expect(outside.inert).toBe(false)
	},
} satisfies Story

// The page behind comes back as soon as the dismiss is underway, while the
// sheet is still sliding out: the background control takes focus and a press.
export const BackgroundLiveWhileClosing = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const outside = outsideOf(canvasElement)
		await expect(outside.inert).toBe(true)

		let closed = false
		canvasElement.addEventListener('sheet-closed', () => {
			closed = true
		})
		// @spec components/infrastructure/fan/web/global/bottom-sheet "A tap while it closes"
		await userEvent.click(zoneOf(canvasElement))
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(outside.inert).toBe(false)
		outside.focus()
		await expect(document.activeElement).toBe(outside)
		outside.click()
		await waitFor(() =>
			expect(canvasElement.querySelector('#pressed')?.textContent).toBe('1'),
		)

		await waitFor(() => expect(closed).toBe(true))
	},
} satisfies Story

// Content that changes layout inside the body (an element appears, then goes)
// leaves the body flush at the bottom and the scroll area where it was: the
// `contain: layout` guard against Chromium's snap re-evaluation offset.
export const StableWhileContentChanges = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const toggle = canvasElement.querySelector('#toggle-extra') as HTMLElement
		const flush = () =>
			Math.abs(
				bodyOf(canvasElement).getBoundingClientRect().bottom - innerHeight,
			)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The sheet stays put when its content changes"
		await expect(getComputedStyle(bodyOf(canvasElement)).contain).toBe('layout')
		for (const shown of [true, false, true]) {
			// A re-snap the guard failed to prevent begins when the new content is
			// laid out; any scroll it started has come to rest.
			await restAfter(area, () => toggle.click())
			await waitFor(() =>
				expect(canvasElement.querySelector('#extra') !== null).toBe(shown),
			)
			await expect(flush()).toBeLessThan(1)
			await expect(area.getBoundingClientRect().top).toBeCloseTo(0, 0)
		}

		await dismiss(canvasElement)
	},
} satisfies Story

// On open the `initial-snap` animation (0.01 s, backwards fill) switches the
// dismiss zone's snap alignment off, so the body is the only snap target and
// the browser lands on it with no script involved; afterwards the zone's
// alignment is back.
export const InitialSnap = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const area = scrollAreaOf(canvasElement)
		const scrolls: number[] = []
		area.scrollTo = (() => {
			scrolls.push(1)
		}) as typeof area.scrollTo
		const frames: string[] = []
		const raf = window.requestAnimationFrame.bind(window)
		window.requestAnimationFrame = (cb: FrameRequestCallback) => {
			// The component's own file: this one is in every stack read here.
			if (new Error().stack?.includes('/bottom-sheet.ts')) frames.push('sheet')
			return raf(cb)
		}
		try {
			await open(canvasElement)
		} finally {
			window.requestAnimationFrame = raf
		}

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The browser's own scrolling"
		const style = getComputedStyle(area)
		// The entry slide is the sheet body's, not the scroll area's.
		await expect(style.animationName).toBe('initial-snap')
		await expect(style.animationDuration.split(', ')[0]).toBe('0.01s')
		await expect(style.animationFillMode.split(', ')[0]).toBe('backwards')
		await expect(scrolls).toHaveLength(0)
		await expect(frames).toHaveLength(0)

		// While the animation runs only the body is a snap target.
		const zone = zoneOf(canvasElement)
		await expect(getComputedStyle(zone).scrollSnapAlign).toBe('start')
		await expect(getComputedStyle(bodyOf(canvasElement)).scrollSnapAlign).toBe(
			'end',
		)
		area.style.animationDuration = '600s'
		await expect(getComputedStyle(zone).scrollSnapAlign).toBe('none')
		await expect(getComputedStyle(bodyOf(canvasElement)).scrollSnapAlign).toBe(
			'end',
		)
		// Once it is over the zone's alignment is restored.
		area.style.animationDuration = ''
		await waitFor(() =>
			expect(getComputedStyle(zone).scrollSnapAlign).toBe('start'),
		)
		await expect(
			Math.abs(
				bodyOf(canvasElement).getBoundingClientRect().bottom - innerHeight,
			),
		).toBeLessThan(1)

		await dismiss(canvasElement)
	},
} satisfies Story

// The sheet is at its open position as soon as it is shown. An animated scroll
// to that position (CSS `scroll-behavior: smooth` on the scroll area) can stop
// short of it; the body then never reads as fully shown, so a swipe down hides
// the sheet without closing it and the next tap only closes the unseen sheet.
export const OpensFullyAtOnce = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const area = scrollAreaOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		vmOf(canvasElement).open = true
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(true))
		await nextPaint()

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Whole sheet shown on open"
		await expect(area.scrollTop).toBeGreaterThanOrEqual(
			area.scrollHeight - area.clientHeight - 1,
		)

		await dismiss(canvasElement)
	},
} satisfies Story

// A dismissable sheet marks its scroll area, its dismiss zone is a snap stop
// above the body, and scrolling up (a swipe down moves the finger down and
// scrollTop falls) brings the zone into view.
export const ScrollSnapDismiss = {
	render: behaviour,
	args: { open: true, dismissable: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const zone = zoneOf(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Swipe down"
		await expect(area.dataset.dismissable).toBe('true')
		await waitFor(() =>
			expect(getComputedStyle(zone).scrollSnapAlign).toBe('start'),
		)
		await expect(getComputedStyle(area).overscrollBehaviorY).toBe('none')
		const before = zone.getBoundingClientRect().bottom
		await expect(before).toBeLessThanOrEqual(
			bodyOf(canvasElement).getBoundingClientRect().top + 1,
		)
		jumpTo(area, area.scrollTop - 60)
		await waitFor(() =>
			expect(zone.getBoundingClientRect().bottom).toBeCloseTo(before + 60, 0),
		)

		await snapBack(area)
		await dismiss(canvasElement)
	},
} satisfies Story

// A real swipe down: the finger drags the sheet to the dismiss zone, an
// IntersectionObserver on the sheet body sees it leave the viewport, and only
// then the popover is hidden, `open` turns false and `sheet-closed` is sent;
// no `scrollsnapchange` listener is involved.
export const SwipeDownDismiss = {
	render: behaviour,
	args: { open: false, dismissable: true },
	play: async ({ canvasElement }) => {
		const area = scrollAreaOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		const registered: string[] = []
		const add = area.addEventListener.bind(area)
		area.addEventListener = ((type: string, ...rest: unknown[]) => {
			registered.push(type)
			return (add as (...a: unknown[]) => void)(type, ...rest)
		}) as typeof area.addEventListener
		const observed: Element[] = []
		const observe = IntersectionObserver.prototype.observe
		IntersectionObserver.prototype.observe = function (
			this: IntersectionObserver,
			target: Element,
		) {
			observed.push(target)
			observe.call(this, target)
		}
		try {
			await open(canvasElement)
		} finally {
			IntersectionObserver.prototype.observe = observe
		}
		const hides = watchHide(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Swipe down"
		await expect(observed).toEqual([bodyOf(canvasElement)])
		await expect(registered).not.toContain('scrollsnapchange')
		const swiped = await swipeVertically('.sheet-body', [600])
		if (!swiped) return
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
		await expect(closed.n).toBe(1)
		await expect(vmOf(canvasElement).open).toBe(false)
		await expect(hides).toHaveLength(1)
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "It does not come back"
		window.scrollTo(0, 0)
		await nextPaint()
		await expect(dialog.matches(':popover-open')).toBe(false)
		await expect(hides).toHaveLength(1)
	},
} satisfies Story

// No scroll ratio and no `scrollsnapchange` decide a dismiss: a sheet dragged
// part-way and let go stays open, a `pointerup` at any such position closes
// nothing and the scroll area never loses its pointer events.
export const NoRatioHeuristics = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const hides = watchHide(canvasElement)
		touch(area)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Released part of the way"
		// The old pointerup rule closed below a quarter of the scroll range.
		await restAfter(area, () => jumpTo(area, maxScroll(area) * 0.2))
		// A close taken on this would lift the inert as it began, then scroll the
		// sheet away.
		await restAfter(area, () => area.dispatchEvent(new Event('pointerup')))
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await bodyReported(canvasElement)
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(getComputedStyle(area).pointerEvents).not.toBe('none')
		await expect(closed.n).toBe(0)
		await expect(hides).toHaveLength(0)

		await snapBack(area)
		await dismiss(canvasElement)
	},
} satisfies Story

// Scrolling the engine does by itself, or a script does, is not a dismiss: the
// sheet stays open at the dismiss zone until a person has touched it.
export const IgnoresProgrammaticScroll = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The browser's own scrolling"
		// Past the initial-snap animation and a settle on the body (`ready`),
		// untouched.
		await expect(dialog.matches(':popover-open')).toBe(true)
		// A script moves the sheet to the dismiss zone: still no dismiss.
		await restAfter(area, () => jumpTo(area, 0))
		// Nothing may follow: a dismiss is taken on the observer's report.
		await bodyReported(canvasElement)
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(closed.n).toBe(0)
		// A person touches it: the body settles again, then leaves, and that closes.
		touch(area)
		await restAfter(area, () => {
			area.style.scrollSnapType = ''
			area.scrollTo({ top: maxScroll(area), behavior: 'instant' })
		})
		area.scrollTo({ top: 0, behavior: 'instant' })
		await waitFor(() => expect(closed.n).toBe(1))
		await expect(dialog.matches(':popover-open')).toBe(false)
	},
} satisfies Story

// Detection rests on the IntersectionObserver alone: opening and swiping away
// register no `scrollsnapchange`, `scrollend` or `pointerup` listener, so an
// engine without `scrollsnapchange` closes the same way.
export const ObserverOnly = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const area = scrollAreaOf(canvasElement)
		const registered: string[] = []
		for (const target of [area, document] as EventTarget[]) {
			const add = target.addEventListener.bind(target)
			target.addEventListener = ((type: string, ...rest: unknown[]) => {
				registered.push(type)
				return (add as (...a: unknown[]) => void)(type, ...rest)
			}) as typeof target.addEventListener
		}
		const closed = countEvents(canvasElement, 'sheet-closed')
		try {
			await open(canvasElement)
			touch(area)
			jumpTo(area, 0)
			await waitFor(() => expect(closed.n).toBe(1))
		} finally {
			for (const target of [area, document] as EventTarget[]) {
				delete (target as { addEventListener?: unknown }).addEventListener
			}
		}

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Swipe down"
		await expect(registered).not.toContain('scrollsnapchange')
		await expect(registered).not.toContain('scrollend')
		await expect(registered).not.toContain('pointerup')
		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(false)
	},
} satisfies Story

// Dragging down and back before lifting leaves the sheet open, without a hide
// or a `sheet-closed`, and no pointer-events lock on the scroll area; once
// really dismissed, a later upward scroll of the page does not bring it back.
export const NoBounceBack = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const hides = watchHide(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "A swipe taken back"
		const rest = watchScrollRest(area)
		const dragged = await swipeVertically('.sheet-body', [
			Math.round(maxScroll(area) * 0.4),
			0,
		])
		if (!dragged) return
		// The snap back after the drag has ended before the checks.
		await nextPaint()
		await waitFor(() => expect(rest.atRest).toBe(true), { timeout: 10_000 })
		rest.stop()
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(hides).toHaveLength(0)
		await expect(closed.n).toBe(0)
		await expect(getComputedStyle(area).pointerEvents).not.toBe('none')

		await dismiss(canvasElement)
		window.scrollBy(0, -200)
		// A scroll is dispatched in a frame's rendering step, so a paint is the
		// moment a reopening would follow it.
		await nextPaint()
		await expect(dialog.matches(':popover-open')).toBe(false)
	},
} satisfies Story

// The sheet enters by moving up from below the bottom edge, not by fading
// (M3 "Don't fade a bottom sheet as it enters and exits"): its scroll area
// plays a 400 ms keyframe from one sheet-height down, and the sheet's opacity
// never changes.
export const RisesFromTheBottom = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/bottom-sheet "The sheet enters by moving, not by fading"
		const dialog = await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const body = bodyOf(canvasElement)
		await expect(getComputedStyle(dialog).opacity).toBe('1')

		// Replay the entry and step through it. The sheet's rest position is
		// the one the slide ends at; at no point of the slide may it lie above
		// that position, and the scroll range must not change (a slide that
		// widens it makes the snap land too high, so the sheet jumps up and
		// sinks back as the slide ends).
		await transitionsEnded(canvasElement)
		const rest = body.getBoundingClientRect().top
		const restScrollHeight = area.scrollHeight
		const restScrollTop = area.scrollTop
		body.style.animation = 'none'
		void body.offsetHeight
		body.style.animation = ''
		const slides = pausableAnimations(canvasElement).filter(
			(a) => (a as CSSAnimation).animationName === 'sheet-rise',
		)
		await expect(slides).toHaveLength(1)
		let previous = Number.POSITIVE_INFINITY
		for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
			await seekMotion(slides, progress)
			const top = body.getBoundingClientRect().top
			await expect(top).toBeGreaterThanOrEqual(rest - 1)
			await expect(top).toBeLessThanOrEqual(previous + 1)
			await expect(area.scrollHeight).toBe(restScrollHeight)
			await expect(area.scrollTop).toBe(restScrollTop)
			previous = top
		}
		await expect(previous).toBeLessThanOrEqual(rest + 1)
		// It starts below the screen's bottom edge, out of sight.
		await seekMotion(slides, 0)
		await expect(body.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			innerHeight - 1,
		)
		finishMotion(slides)
	},
} satisfies Story

// Under reduced motion the sheet is at its resting place in the first frame and
// fades in over at most 100 ms (it does not slide).
export const EntryUnderReducedMotion = {
	tags: ['reduced-motion'],
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement, globals }) => {
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		await expect(reduced).toBe(globals.reducedMotion)
		if (!reduced) return
		// @spec components/infrastructure/fan/web/global/bottom-sheet "Entry under reduced motion"
		// @spec components/infrastructure/fan/web/global/design-tokens "A surface appears under reduced motion"
		await ready(canvasElement)
		const body = bodyOf(canvasElement)
		await transitionsEnded(canvasElement)
		const rest = body.getBoundingClientRect().top
		body.style.animation = 'none'
		void body.offsetHeight
		body.style.animation = ''
		const fades = pausableAnimations(canvasElement).filter(
			(a) => (a as CSSAnimation).animationName === 'fade-from-clear',
		)
		await expect(fades).toHaveLength(1)
		await expect(
			Number(fades[0].effect?.getComputedTiming().duration),
		).toBeLessThanOrEqual(100)
		const opacity = () => Number.parseFloat(getComputedStyle(body).opacity)
		// First frame: in place, not yet shown.
		await seekMotion(fades, 0)
		await expect(body.getBoundingClientRect().top).toBeCloseTo(rest, 0)
		await expect(opacity()).toBeLessThan(0.1)
		await seekMotion(fades, 0.5)
		await expect(body.getBoundingClientRect().top).toBeCloseTo(rest, 0)
		await expect(opacity()).toBeGreaterThan(0.1)
		finishMotion(fades)
		await nextPaint()
		await expect(opacity()).toBe(1)
	},
} satisfies Story

// A dismiss is the scroll: the popover is hidden when the body has left the
// viewport, and the popover has no transition of its own (no `overlay`
// discrete transition) while the backdrop is tied to the scroll position.
export const CloseIsTheScroll = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const hides = watchHide(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "It slides out"
		await userEvent.click(zoneOf(canvasElement))
		await waitFor(() => expect(dialog.matches(':popover-open')).toBe(false))
		await expect(hides).toHaveLength(1)
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)

		const style = getComputedStyle(dialog)
		await expect(style.transitionBehavior).toBe('normal')
		await expect(style.transitionProperty).not.toContain('overlay')
		if (CSS.supports('animation-timeline: scroll()')) {
			const backdrop = getComputedStyle(dialog, '::backdrop')
			await expect(backdrop.animationName).toBe('fade-in')
			await expect(backdrop.animationTimeline).toBe('--sheet-scroll')
		}
	},
} satisfies Story

// Tapping the dimmed area closes a dismissable sheet (scroll to the closed
// stop, hide, `open` false, `sheet-closed`); on a sheet that is not
// dismissable the same tap closes nothing.
export const TapOutside = {
	render: behaviour,
	args: { open: true, dismissable: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const hides = watchHide(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Tap outside"
		await userEvent.click(zoneOf(canvasElement))
		await waitFor(() => expect(closed.n).toBe(1))
		await expect(dialog.matches(':popover-open')).toBe(false)
		await expect(hides).toHaveLength(1)
		await expect(vmOf(canvasElement).open).toBe(false)

		const vm = vmOf(canvasElement)
		vm.dismissable = false
		await open(canvasElement)
		// Not a pointer click: the zone takes no pointer events. A dismiss would
		// lift the inert as it began, and scroll the sheet away.
		await restAfter(scrollAreaOf(canvasElement), () =>
			zoneOf(canvasElement).click(),
		)
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(closed.n).toBe(1)
		await expect(hides).toHaveLength(1)

		await finish(canvasElement)
	},
} satisfies Story

// With motion allowed the backdrop follows the scroll: full at the body, clear
// at the dismiss zone, in between half way. Where the engine cannot tie an
// animation to a scroll position the stylesheet falls back to an opacity
// transition, which the base rule of the backdrop always carries.
export const BackdropFollowsScroll = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const opacity = () =>
			Number.parseFloat(getComputedStyle(dialog, '::backdrop').opacity)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "The page clears with the swipe"
		await expect(CSS.supports('animation-timeline: scroll()')).toBe(true)
		await expect(opacity()).toBeCloseTo(1, 1)
		jumpTo(area, maxScroll(area) / 2)
		await waitFor(() => expect(opacity()).toBeCloseTo(0.5, 1))
		jumpTo(area, 0)
		await waitFor(() => expect(opacity()).toBeCloseTo(0, 1))
		await snapBack(area)

		// The rules: the scroll-driven animation only inside an
		// `@supports (animation-timeline: scroll())` block, the transition fallback
		// outside it.
		const found = { timeline: false, fallback: false, leaked: false }
		const visit = (rules: CSSRuleList, supported: boolean): void => {
			for (const rule of Array.from(rules)) {
				const inner = rule as CSSGroupingRule
				const isSupports =
					rule instanceof CSSSupportsRule &&
					rule.conditionText.includes('animation-timeline')
				if (
					rule instanceof CSSStyleRule &&
					rule.selectorText.includes('::backdrop')
				) {
					const timeline = rule.style.getPropertyValue('animation-timeline')
					if (timeline) {
						found.timeline = true
						if (!supported) found.leaked = true
					}
					if (rule.style.getPropertyValue('transition').includes('opacity')) {
						if (!supported) found.fallback = true
					}
				}
				if (inner.cssRules) visit(inner.cssRules, supported || isSupports)
			}
		}
		for (const sheet of Array.from(document.styleSheets)) {
			try {
				visit(sheet.cssRules, false)
			} catch {
				// A cross-origin sheet cannot be read.
			}
		}
		await expect(found.timeline).toBe(true)
		await expect(found.leaked).toBe(false)
		await expect(found.fallback).toBe(true)

		await dismiss(canvasElement)
	},
} satisfies Story

// A sheet that is not dismissable keeps the page inert for its whole life:
// Escape and a tap on the dimmed area close nothing, the dismiss zone stays in
// the DOM hidden from assistive technology with no snap alignment and no
// pointer events, and the body is the one snap target.
export const NotDismissable = {
	render: behaviour,
	args: { open: false, dismissable: false },
	play: async ({ canvasElement }) => {
		const dialog = dialogOf(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Backdrop of a sheet that cannot be dismissed"
		// The fade is read as it starts: the backdrop's own opacity transition.
		vmOf(canvasElement).open = true
		const fade = await waitFor(() => {
			const found = dialog
				.getAnimations({ subtree: true })
				.find(
					(a) =>
						a instanceof CSSTransition &&
						a.transitionProperty === 'opacity' &&
						(a.effect as KeyframeEffect).pseudoElement === '::backdrop',
				)
			if (!found) throw new Error('the backdrop is not fading')
			return found
		})
		await expect(fade.effect?.getComputedTiming().duration).toBe(400)
		const frames = (fade.effect as KeyframeEffect).getKeyframes()
		await expect(frames.map((f) => f.opacity)).toEqual(['0', '1'])

		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const zone = zoneOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const scrolls: number[] = []
		area.scrollTo = (() => {
			scrolls.push(1)
		}) as typeof area.scrollTo

		// @spec components/infrastructure/fan/web/global/bottom-sheet "No way to dismiss it"
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await expect(area.dataset.dismissable).toBe('false')
		await expect(zone.getAttribute('aria-hidden')).toBe('true')
		await expect(getComputedStyle(zone).scrollSnapAlign).toBe('none')
		await expect(getComputedStyle(zone).pointerEvents).toBe('none')
		await expect(getComputedStyle(bodyOf(canvasElement)).scrollSnapAlign).toBe(
			'end',
		)
		await userEvent.keyboard('{Escape}')
		// Not a pointer click: the zone takes no pointer events. Both are handled
		// by the time the calls return: a dismiss would already have called
		// `scrollTo` and lifted the inert.
		zone.click()
		await expect(dialog.matches(':popover-open')).toBe(true)
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await expect(scrolls).toHaveLength(0)
		await expect(closed.n).toBe(0)

		delete (area as { scrollTo?: unknown }).scrollTo
		await finish(canvasElement)
	},
} satisfies Story

// Content put inside <bottom-sheet> is projected into the sheet body, below the
// handle bar.
export const SlottedContent = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const content = canvasElement.querySelector('.story-content') as HTMLElement
		const handle = canvasElement.querySelector('.handle-bar') as HTMLElement

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Content in a sheet"
		await expect(bodyOf(canvasElement).contains(content)).toBe(true)
		await expect(content.closest('bottom-sheet')).not.toBeNull()
		await expect(
			handle.compareDocumentPosition(content) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		await expect(content.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			handle.getBoundingClientRect().bottom - 1,
		)

		await dismiss(canvasElement)
	},
} satisfies Story

// Opening moves focus into the sheet; closing gives it back to the control that
// had it, and the sheet pushes no history entry of its own.
export const FocusAndHistory = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const outside = outsideOf(canvasElement)
		outside.focus()
		await expect(document.activeElement).toBe(outside)
		const length = history.length
		const pushed: unknown[] = []
		const push = history.pushState.bind(history)
		history.pushState = (...args: Parameters<History['pushState']>) => {
			pushed.push(args)
			push(...args)
		}
		try {
			await open(canvasElement)

			// @spec components/infrastructure/fan/web/global/bottom-sheet "Focus goes in and comes back"
			await expect(bodyOf(canvasElement).contains(document.activeElement)).toBe(
				true,
			)
			await expect(history.length).toBe(length)
			await expect(pushed).toHaveLength(0)

			await finish(canvasElement)
			// @spec components/infrastructure/fan/web/global/bottom-sheet "Focus goes in and comes back"
			await expect(document.activeElement).toBe(outside)
			await expect(history.length).toBe(length)
			await expect(pushed).toHaveLength(0)
		} finally {
			history.pushState = push
		}
	},
} satisfies Story

// Motion preferences: with motion allowed the dismiss is a smooth scroll that
// is still under way when the tap returns; with motion reduced it is a jump
// and the sheet is gone by then, and the backdrop's fallback transition is
// near-instant. Runs in both browser contexts.
export const MotionPreference = {
	tags: ['reduced-motion'],
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement, globals }) => {
		const dialog = await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		await expect(reduced).toBe(globals.reducedMotion)
		const seconds = (value: string) => Number.parseFloat(value)
		const closed = countEvents(canvasElement, 'sheet-closed')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Smooth unless motion is reduced"
		await userEvent.click(zoneOf(canvasElement))
		if (reduced) {
			await expect(getComputedStyle(area).scrollBehavior).toBe('auto')
			await expect(dialog.matches(':popover-open')).toBe(false)
			await expect(closed.n).toBe(1)
			// The sheet fades in where it would rise (the sheet body's animation), over 100 ms, as the backdrop does.
			await expect(getComputedStyle(bodyOf(canvasElement)).animationName).toBe(
				'fade-from-clear',
			)
			await expect(
				seconds(getComputedStyle(bodyOf(canvasElement)).animationDuration),
			).toBeCloseTo(0.1, 2)
			await expect(
				seconds(getComputedStyle(dialog, '::backdrop').transitionDuration),
			).toBeCloseTo(0.1, 2)
		} else {
			// The dismiss scroll asks for smooth itself (`scrollTo`), so the sheet
			// is still shown just after the tap; the scroll area sets no
			// `scroll-behavior`, which would animate the opening snap too.
			await expect(getComputedStyle(area).scrollBehavior).toBe('auto')
			await expect(dialog.matches(':popover-open')).toBe(true)
			await waitFor(() => expect(closed.n).toBe(1))
			await expect(
				seconds(getComputedStyle(bodyOf(canvasElement)).animationDuration),
			).toBeCloseTo(0.4, 2)
			await expect(
				seconds(getComputedStyle(dialog, '::backdrop').transitionDuration),
			).toBeCloseTo(0.4, 2)
		}
	},
} satisfies Story

// Taking the sheet out of the page while it is open undoes what it set up:
// the popover is hidden, the page is no longer inert, and the dismiss zone's
// click, the Escape listener and the observer are gone.
export const DetachCleanup = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<button type="button" id="outside" click.trigger="pressed = pressed + 1">背景のボタン</button>
				<button type="button" id="remove" click.trigger="mounted = false">外す</button>
				<bottom-sheet if.bind="mounted" open.bind="open" aria-label="詳細">
					<p>東京ドーム — 水道橋駅から徒歩5分</p>
				</bottom-sheet>
			`,
			props: { ...args, pressed: 0, mounted: true },
			register: [BottomSheet],
		}),
	args: { open: true },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const zone = zoneOf(canvasElement)
		const host = canvasElement.querySelector('bottom-sheet') as HTMLElement
		const outside = outsideOf(canvasElement)
		await expect(outside.inert).toBe(true)

		const hides = watchHide(canvasElement)
		const scrolls: number[] = []
		area.scrollTo = (() => {
			scrolls.push(1)
		}) as typeof area.scrollTo
		const closed = countEvents(canvasElement, 'sheet-closed')
		let disconnects = 0
		const disconnect = IntersectionObserver.prototype.disconnect
		IntersectionObserver.prototype.disconnect = function (
			this: IntersectionObserver,
		) {
			disconnects += 1
			disconnect.call(this)
		}
		try {
			;(canvasElement.querySelector('#remove') as HTMLElement).click()
			await waitFor(() =>
				expect(canvasElement.querySelector('bottom-sheet')).toBeNull(),
			)
		} finally {
			IntersectionObserver.prototype.disconnect = disconnect
		}

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Leaving the screen"
		await expect(host.isConnected).toBe(false)
		await expect(hides.length).toBeGreaterThanOrEqual(1)
		await expect(outside.inert).toBe(false)
		await expect(disconnects).toBeGreaterThanOrEqual(1)
		// The dismiss zone no longer reacts to a tap, nor the document to Escape.
		zone.click()
		// Both events are handled before the dispatch returns.
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
		await expect(scrolls).toHaveLength(0)
		await expect(closed.n).toBe(0)
		await expect(dialog.matches(':popover-open')).toBe(false)
	},
} satisfies Story

// A sheet is promoted to the Top Layer, where it inherits from <html> and not
// from <body>: its text takes the on-surface role (near-white) from the global
// rule, and reads against the sheet's dark surface-container.
export const TextOnDarkSurface = {
	render: behaviour,
	args: { open: true, heading: '会場アクセス' },
	play: async ({ canvasElement }) => {
		const dialog = await ready(canvasElement)
		const onSurface = resolveColor(
			canvasElement,
			'var(--md-sys-color-on-surface)',
		)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Readable text"
		const texts = [
			dialog,
			canvasElement.querySelector('.sheet-heading'),
			canvasElement.querySelector('.story-content p'),
		] as HTMLElement[]
		for (const el of texts) {
			await expect(getComputedStyle(el).color).toBe(onSurface)
		}
		const text = composite(onSurface)
		const surface = composite(
			resolveColor(canvasElement, 'var(--md-sys-color-surface-container)'),
		)
		await expect(luminance(text)).toBeGreaterThan(0.8)
		await expect(luminance(surface)).toBeLessThan(0.05)
		await expect(
			composite(getComputedStyle(bodyOf(canvasElement)).backgroundColor),
		).toEqual(surface)
		await expect(contrast(text, surface)).toBeGreaterThanOrEqual(WCAG_AA)

		await dismiss(canvasElement)
	},
} satisfies Story

// The global rule that gives popovers and dialogs their text colour is wrapped
// in :where(), so it counts for no specificity: the lowest-specificity rule
// that targets such an element, a bare type selector in the same layer, wins
// over it.
export const GlobalTextRuleHasNoSpecificity = {
	render: behaviour,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const rules: string[] = []
		const visit = (list: CSSRuleList): void => {
			for (const rule of Array.from(list)) {
				if (
					rule instanceof CSSStyleRule &&
					rule.selectorText.includes('[popover]') &&
					rule.style.getPropertyValue('color') ===
						'var(--md-sys-color-on-surface)'
				) {
					rules.push(rule.selectorText)
				}
				const group = rule as CSSGroupingRule
				if (group.cssRules) visit(group.cssRules)
			}
		}
		for (const sheet of Array.from(document.styleSheets)) {
			try {
				visit(sheet.cssRules)
			} catch {
				// A cross-origin sheet cannot be read.
			}
		}

		await expect(rules.length).toBeGreaterThan(0)
		for (const selector of rules) {
			await expect(selector).toMatch(/^:where\(.*\)$/)
		}

		const override = document.createElement('style')
		override.textContent =
			'@layer global { dialog.probe { color: rgb(255 0 0) } }'
		document.head.append(override)
		const probe = document.createElement('dialog')
		probe.className = 'probe'
		probe.setAttribute('popover', 'manual')
		canvasElement.append(probe)
		try {
			probe.showPopover()
			await expect(getComputedStyle(probe).color).toBe('rgb(255, 0, 0)')
		} finally {
			probe.remove()
			override.remove()
		}
	},
} satisfies Story

// Who closed the sheet decides what it reports. A person closing it (Escape, a
// tap on the dimmed area, a swipe) gets `sheet-closed` and `open` false; the
// parent turning `open` off itself, as the consumer does on the Android back
// gesture's `popstate`, gets no `sheet-closed` (it would loop) and one
// `sheet-hidden` once the sheet has finished closing.
export const CloseEvents = {
	render: behaviour,
	args: { open: false, dismissable: true },
	play: async ({ canvasElement }) => {
		const vm = vmOf(canvasElement)
		const dialog = dialogOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const hidden = countEvents(canvasElement, 'sheet-hidden')
		// What the sheet looked like when `sheet-hidden` arrived.
		const atHidden: { popoverOpen: boolean; inert: boolean }[] = []
		canvasElement.addEventListener('sheet-hidden', () => {
			atHidden.push({
				popoverOpen: dialog.matches(':popover-open'),
				inert: outsideOf(canvasElement).inert,
			})
		})
		const hides = watchHide(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Escape"
		// @spec components/infrastructure/fan/web/global/bottom-sheet "Tap outside"
		// Escape: the scroll-to-closed-stop dismiss, `open` false, `sheet-closed`.
		await open(canvasElement)
		await userEvent.keyboard('{Escape}')
		await waitFor(() => expect(closed.n).toBe(1))
		await expect(dialog.matches(':popover-open')).toBe(false)
		await expect(vm.open).toBe(false)
		await expect(hides).toHaveLength(1)

		// A tap on the dimmed area.
		await open(canvasElement)
		await userEvent.click(zoneOf(canvasElement))
		await waitFor(() => expect(closed.n).toBe(2))
		await expect(vm.open).toBe(false)

		// A swipe (only where the browser can send touch input).
		await open(canvasElement)
		if (await swipeVertically('.sheet-body', [600])) {
			await waitFor(() => expect(closed.n).toBe(3))
			await expect(vm.open).toBe(false)
		} else {
			await finish(canvasElement)
			closed.n = 3
		}
		await expect(hidden.n).toBe(3)

		// The consumer closes it on `popstate`: the programmatic path.
		const onPopState = () => {
			vm.open = false
		}
		window.addEventListener('popstate', onPopState)
		try {
			await open(canvasElement)
			window.dispatchEvent(new PopStateEvent('popstate'))
			await waitFor(() => expect(hidden.n).toBe(4))
		} finally {
			window.removeEventListener('popstate', onPopState)
		}
		// `sheet-closed` would have been sent before `sheet-hidden`, in the same
		// call.
		await expect(closed.n).toBe(3)
		await expect(hidden.n).toBe(4)
		// By then the sheet had finished closing: hidden, page live again.
		await expect(atHidden[3]).toEqual({ popoverOpen: false, inert: false })
		await expect(dialog.matches(':popover-open')).toBe(false)
	},
} satisfies Story

// A sheet opened while another is open (the follow limit sheet over a concert
// sheet): the one on top takes the screen. The two sit in different subtrees,
// as the shell's sheet and a page's sheet do.
const stackedTemplate = `
	<div id="page">
		<bottom-sheet id="under" aria-label="公演">
			<div style="padding: 16px;"><button type="button" id="under-button">Follow</button></div>
		</bottom-sheet>
	</div>
	<bottom-sheet id="over" aria-label="フォローの上限">
		<div style="padding: 16px;"><button type="button" id="over-button">HALL にする</button></div>
	</bottom-sheet>
`

export const OpenedOverAnotherSheet = {
	render: () =>
		defineAureliaStory({ template: stackedTemplate, register: [BottomSheet] }),
	play: async ({ canvasElement }) => {
		const part = (id: string) =>
			canvasElement.querySelector(`#${id}`) as HTMLElement
		const sheet = (id: string) =>
			CustomElement.for<BottomSheet>(part(id)).viewModel
		const dialog = (id: string) =>
			part(id).querySelector('dialog') as HTMLDialogElement
		const canFocus = (id: string) => {
			part(id).focus()
			return document.activeElement === part(id)
		}
		const open = async (id: string) => {
			sheet(id).open = true
			await waitFor(() =>
				expect(dialog(id).matches(':popover-open')).toBe(true),
			)
			await transitionsEnded(dialog(id))
		}
		const closed = (id: string) =>
			waitFor(() => expect(dialog(id).matches(':popover-open')).toBe(false))

		try {
			await open('under')
			await open('over')

			// @spec components/infrastructure/fan/web/global/bottom-sheet "Sheet opened over another sheet"
			await expect(canFocus('over-button')).toBe(true)
			await expect(canFocus('under-button')).toBe(false)

			// Escape closes only the sheet on top, and the one below works again.
			await userEvent.keyboard('{Escape}')
			await closed('over')
			await expect(dialog('under').matches(':popover-open')).toBe(true)
			await expect(canFocus('under-button')).toBe(true)

			// The sheet below closes first: the one on top keeps the screen.
			await open('over')
			sheet('under').open = false
			await closed('under')
			await expect(canFocus('over-button')).toBe(true)

			sheet('over').open = false
			await closed('over')
			await expect(canvasElement.querySelector('[inert]')).toBeNull()
		} finally {
			// A sheet left open keeps the page inert, which takes the test
			// runner's page down with it.
			for (const id of ['under', 'over']) sheet(id).open = false
			await closed('under')
			await closed('over')
		}
	},
} satisfies Story

// A sheet that must be answered has no dismiss stop, but the scroll range above
// it remains: a long swipe carries the body off the screen mid-gesture.
export const SwipeNotDismissable = {
	render: behaviour,
	args: { open: true, dismissable: false },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const area = scrollAreaOf(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "A long swipe on it"
		const rest = watchScrollRest(area)
		const swiped = await swipeVertically('.sheet-body', [600])
		if (!swiped) return
		await waitFor(() => expect(rest.atRest).toBe(true), { timeout: 10_000 })
		rest.stop()
		await bodyReported(canvasElement)

		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(true)
		await expect(closed.n).toBe(0)
		await expect(outsideOf(canvasElement).inert).toBe(true)
		await finish(canvasElement)
	},
} satisfies Story

// While the sheet slides away it is still in the top layer over the page, so a
// tap has to fall through it. `click()` would skip hit testing.
export const TapWhileClosing = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const outside = outsideOf(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "A tap while it closes"
		await userEvent.click(zoneOf(canvasElement))
		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(true)
		const box = outside.getBoundingClientRect()
		await expect(
			document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
		).toBe(outside)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "A touch ends the slide"
		await userEvent.click(outside)
		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(false)

		await waitFor(() => expect(closed.n).toBe(1))
	},
} satisfies Story

// A tap that lands on the page while the sheet slides away may ask for the sheet
// again: the close is over by then, so the request is not lost.
export const ReopenByTapWhileClosing = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const closed = countEvents(canvasElement, 'sheet-closed')
		const outside = outsideOf(canvasElement)
		outside.addEventListener('click', () => {
			vmOf(canvasElement).open = true
		})

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Opened again while closing"
		await userEvent.click(zoneOf(canvasElement))
		await userEvent.click(outside)
		await ready(canvasElement)
		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(true)
		await expect(vmOf(canvasElement).open).toBe(true)
		await expect(closed.n).toBe(1)
		await finish(canvasElement)
	},
} satisfies Story

export const ReopenByScreenWhileClosing = {
	render: behaviour,
	args: { open: true },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const hidden = countEvents(canvasElement, 'sheet-hidden')

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Opened again while closing"
		vmOf(canvasElement).open = false
		vmOf(canvasElement).open = true
		await ready(canvasElement)
		await expect(dialogOf(canvasElement).matches(':popover-open')).toBe(true)
		await expect(dialogOf(canvasElement).hasAttribute('data-closing')).toBe(
			false,
		)
		await expect(vmOf(canvasElement).open).toBe(true)
		await expect(hidden.n).toBe(0)
		await finish(canvasElement)
	},
} satisfies Story

// The screen closes a sheet that must be answered (a payment that succeeded):
// it has no dismiss snap point while open, and must still slide out.
export const CloseNotDismissable = {
	render: behaviour,
	args: { open: true, dismissable: false },
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const hides = watchHide(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-sheet "Closed by the screen"
		vmOf(canvasElement).open = false
		await waitFor(() => expect(hides).toHaveLength(1))
		await expect(hides[0].visible).toBeLessThanOrEqual(0.1)
		await finish(canvasElement)
	},
} satisfies Story
