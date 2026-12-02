import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { DiscoverySearchBar } from './discovery-search-bar'

const meta = {
	title: 'Routes/Discovery/SearchBar',
	component: DiscoverySearchBar,
	argTypes: {
		query: {
			control: 'text',
			description:
				'The search query; a non-empty one puts Clear in the trailing slot in place of Reset.',
		},
		resetting: {
			control: 'boolean',
			description: 'A reset is loading the top artists; Reset is disabled.',
		},
	},
	args: { query: '', resetting: false },
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<
	typeof DiscoverySearchBar & {
		query: string
		resetting: boolean
	}
>

export default meta
type Story = StoryObj<typeof meta>

/** The search controller's two ways in; nothing is really searched. */
const submit = fn()
const searchNow = fn()
/** What the route hears. */
const onReset = fn()

/**
 * On Discovery's night sky, as the route lays it out: the bar, a stand-in for
 * the onboarding progress row and one for the bubble field, both positioned
 * and the field masked, as the route draws them. The host plays the route:
 * Clear empties the query.
 */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="display:grid; grid-template:'.' 8px 'search' auto 'progress' 56px 'bubbles' 320px / minmax(0,1fr); background:oklch(13% 0.027 262deg)">
			<discovery-search-bar
				search.bind="search"
				resetting.bind="resetting"
				search-clear.trigger="search.searchQuery = ''"
				bubbles-reset.trigger="reset()"
			></discovery-search-bar>
			<div data-testid="progress" style="grid-area:progress; position:relative; display:grid; place-items:center; color:white">タイムテーブル完成まで</div>
			<div data-testid="bubbles" style="grid-area:bubbles; position:relative; mask-image:linear-gradient(to bottom, transparent, black 24px); background:oklch(35.9% 0.135 279deg)"></div>
		</div>`,
		props: {
			search: { searchQuery: args.query, submit, searchNow },
			resetting: args.resetting,
			reset() {
				onReset()
			},
		},
		register: [DiscoverySearchBar],
	})

const parts = (canvasElement: HTMLElement) => {
	const canvas = within(canvasElement)
	return {
		canvas,
		input: () => canvas.getByRole('textbox'),
		bar: () => canvasElement.querySelector('.search-bar') as HTMLElement,
		bubbles: () => canvas.getByTestId('bubbles'),
		progress: () => canvas.getByTestId('progress'),
		reset: () =>
			canvas.getByRole('button', { name: 'トップアーティストにリセット' }),
		clear: () => canvas.queryByRole('button', { name: '検索をクリア' }),
	}
}

/** Discovery at rest: Reset alone in the trailing slot, with no badge. */
export const AtRest = {
	render,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await expect(p.input()).toBeVisible()
		// @spec components/infrastructure/fan/web/route/discovery "At rest"
		// @spec components/infrastructure/fan/web/route/discovery "Reset control sits in the search bar"
		// One control in the trailing slot: Reset, last in the bar.
		const controls = p.bar().querySelectorAll('button')
		await expect(controls).toHaveLength(1)
		await expect(controls[0]).toBe(p.reset())
		await expect(p.clear()).toBeNull()
		// Reset carries only its icon: no badge.
		await expect(p.reset().children).toHaveLength(1)
		await expect(p.reset().firstElementChild?.tagName).toBe('SVG-ICON')
		// The field starts directly under the rows above it, as in the route.
		const progress = p.progress().getBoundingClientRect()
		await expect(p.bubbles().getBoundingClientRect().top).toBe(progress.bottom)
		await expect(progress.top).toBe(p.bar().getBoundingClientRect().bottom)
		// @spec components/infrastructure/fan/web/route/discovery "The search bar is 56 px tall"
		// The M3 search bar's height on a 320 px phone too.
		await expect(p.bar().getBoundingClientRect().height).toBe(56)
	},
} satisfies Story

/** Focus on the bar opens nothing under it and leaves the field alone. */
export const FocusOpensNothing = {
	render,
	tags: ['reduced-motion', 'more-contrast'],
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		const field = p.bubbles()
		const before = field.getBoundingClientRect()
		const progressBefore = p.progress().getBoundingClientRect()

		await userEvent.click(p.input())

		// @spec components/infrastructure/fan/web/route/discovery "Focus opens nothing"
		await expect(p.input()).toHaveFocus()
		// Nothing opens: no popover is shown, and what is drawn under the bar
		// is still the progress row.
		await expect(canvasElement.querySelector(':popover-open')).toBeNull()
		const atProgress = document.elementFromPoint(
			progressBefore.left + progressBefore.width / 2,
			progressBefore.top + progressBefore.height / 2,
		)
		await expect(p.progress().contains(atProgress)).toBe(true)
		// The bubble field is the same element, at the same place and size: it
		// is neither rebuilt nor resized.
		await expect(p.bubbles()).toBe(field)
		await expect(field.getBoundingClientRect()).toEqual(before)
		await expect(p.progress().getBoundingClientRect()).toEqual(progressBefore)
	},
} satisfies Story

/** The first character swaps Reset for Clear. */
export const TypingSwapsResetForClear = {
	render,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await userEvent.click(p.input())

		// @spec components/infrastructure/fan/web/route/discovery "Typing swaps Reset for Clear"
		await userEvent.type(p.input(), 'Y')
		await waitFor(() => expect(p.clear()).not.toBeNull())
		await expect(
			p.canvas.queryByRole('button', { name: 'トップアーティストにリセット' }),
		).toBeNull()
		await expect(p.bar().querySelectorAll('button')).toHaveLength(1)
		await expect(p.input()).toHaveFocus()
	},
} satisfies Story

/** Clear empties the query; Reset comes back and the fan keeps typing. */
export const ClearingRestoresReset = {
	render,
	args: { query: 'YOASOBI' },
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await expect(p.input()).toHaveValue('YOASOBI')
		const clear = p.clear()
		await expect(clear).not.toBeNull()

		// @spec components/infrastructure/fan/web/route/discovery "Clearing restores Reset"
		await userEvent.click(clear as HTMLElement)
		await expect(p.input()).toHaveValue('')
		await waitFor(() => expect(p.reset()).toBeVisible())
		await expect(p.clear()).toBeNull()
		// The focus stays in the input.
		await expect(p.input()).toHaveFocus()
	},
} satisfies Story

/** Reset is a labelled button that a keyboard can use. */
export const ResetIsAccessible = {
	render,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		// @spec components/infrastructure/fan/web/route/discovery "Reset control is accessible"
		const reset = p.reset()
		await expect(reset.tagName).toBe('BUTTON')
		await expect(reset).toHaveAccessibleName('トップアーティストにリセット')
		await expect(reset).not.toHaveAttribute('aria-describedby')
		onReset.mockClear()
		reset.focus()
		await userEvent.keyboard('{Enter}')
		await expect(onReset).toHaveBeenCalledTimes(1)
		// A press on Reset leaves the focus where it is (Safari does not focus
		// a tapped button), and Reset then takes the focus off the bar.
		const press = new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
		})
		reset.dispatchEvent(press)
		await expect(press.defaultPrevented).toBe(true)
		await expect(canvasElement.contains(document.activeElement)).toBe(false)
	},
} satisfies Story

/** Enter, the keyboard's search key, searches at once. */
export const Enter = {
	render,
	play: async ({ canvasElement }) => {
		const input = within(canvasElement).getByRole('textbox')
		await expect(input).toHaveAttribute('enterkeyhint', 'search')
		searchNow.mockClear()
		await userEvent.type(input, 'Vaundy')
		await expect(searchNow).not.toHaveBeenCalled()
		await userEvent.keyboard('{Enter}')
		await expect(searchNow).toHaveBeenCalledTimes(1)
	},
} satisfies Story

/** The Enter that confirms an input method conversion does not search. */
export const ComposingEnter = {
	render,
	args: { query: 'ばうんでぃ' },
	play: async ({ canvasElement }) => {
		const input = within(canvasElement).getByRole('textbox')
		searchNow.mockClear()
		for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
			input.dispatchEvent(
				new KeyboardEvent('keydown', {
					key: 'Enter',
					bubbles: true,
					...init,
				}),
			)
		}
		await expect(searchNow).not.toHaveBeenCalled()
	},
} satisfies Story

/** A reset is loading: Reset is disabled until it ends. */
export const Resetting = {
	render,
	args: { resetting: true },
	play: async ({ canvasElement }) => {
		await expect(parts(canvasElement).reset()).toBeDisabled()
	},
} satisfies Story
