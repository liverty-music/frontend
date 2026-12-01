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
		activeTag: {
			control: 'text',
			description:
				'The genre the bubbles are filtered by; its chip is pressed and Reset carries a badge.',
		},
		isLoadingTag: {
			control: 'boolean',
			description: 'Bubbles are reloading; Reset and every chip are disabled.',
		},
	},
	args: { query: '', activeTag: '', isLoadingTag: false },
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<
	typeof DiscoverySearchBar & {
		query: string
		activeTag: string
		isLoadingTag: boolean
	}
>

export default meta
type Story = StoryObj<typeof meta>

/** The search controller's two ways in; nothing is really searched. */
const submit = fn()
const searchNow = fn()
/** What the route hears. */
const onReset = fn()
const onSelect = fn()

/**
 * On Discovery's night sky, as the route lays it out: the bar, a stand-in for
 * the onboarding progress row and one for the bubble field, both positioned
 * and the field masked, as the route draws them. The host plays the route:
 * Clear empties the query, Reset clears the genre, a chip toggles it.
 */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="display:grid; grid-template:'.' 8px 'search' auto 'progress' 56px 'bubbles' 320px / minmax(0,1fr); background:oklch(13% 0.027 262deg)">
			<discovery-search-bar
				search.bind="search"
				genre.bind="genre"
				search-clear.trigger="search.searchQuery = ''"
				bubbles-reset.trigger="reset()"
				genre-select.trigger="select($event.detail)"
			></discovery-search-bar>
			<div data-testid="progress" style="grid-area:progress; position:relative; display:grid; place-items:center; color:white">タイムテーブル完成まで</div>
			<div data-testid="bubbles" style="grid-area:bubbles; position:relative; mask-image:linear-gradient(to bottom, transparent, black 24px); background:oklch(35.9% 0.135 279deg)"></div>
		</div>`,
		props: {
			search: { searchQuery: args.query, submit, searchNow },
			genre: {
				genreTags: [
					'Rock',
					'Pop',
					'Anime',
					'Jazz',
					'Electronic',
					'Hip-Hop',
					'Metal',
					'R&B',
				],
				activeTag: args.activeTag,
				isLoadingTag: args.isLoadingTag,
			},
			reset(this: { genre: { activeTag: string } }) {
				onReset()
				this.genre.activeTag = ''
			},
			select(this: { genre: { activeTag: string } }, tag: string) {
				onSelect(tag)
				this.genre.activeTag = this.genre.activeTag === tag ? '' : tag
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
		chips: () => canvasElement.querySelector('.genre-chips') as HTMLElement,
		bubbles: () => canvas.getByTestId('bubbles'),
		progress: () => canvas.getByTestId('progress'),
		reset: () =>
			canvas.getByRole('button', { name: 'トップアーティストにリセット' }),
		clear: () => canvas.queryByRole('button', { name: '検索をクリア' }),
		badge: () => canvasElement.querySelector('.reset-badge'),
	}
}

const isOpen = (chips: HTMLElement) => chips.matches(':popover-open')

/**
 * For a story that ends with the chips open: their row is as wide as the
 * screen and scrolls sideways on purpose, which the fits-the-screen check
 * reads as the page scrolling sideways.
 */
const chipsOpenAtEnd = {
	fitsScreen: {
		disable:
			'the genre chips are open: a row as wide as the screen that scrolls sideways on purpose',
	},
}

/** Discovery at rest: Reset alone in the trailing slot, no chip shown. */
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
		await expect(isOpen(p.chips())).toBe(false)
		await expect(p.chips()).not.toBeVisible()
		// The field starts directly under the rows above it, as in the route.
		const progress = p.progress().getBoundingClientRect()
		await expect(p.bubbles().getBoundingClientRect().top).toBe(progress.bottom)
		await expect(progress.top).toBe(p.bar().getBoundingClientRect().bottom)
		// @spec components/infrastructure/fan/web/route/discovery "The search bar is 56 px tall"
		// The M3 search bar's height on a 320 px phone too.
		await expect(p.bar().getBoundingClientRect().height).toBe(56)
		// No badge while no genre is active.
		await expect(p.badge()).toBeNull()
	},
} satisfies Story

/** Focus on the bar opens the chips over the rows under it. */
export const FocusOpensChips = {
	render,
	parameters: chipsOpenAtEnd,
	// The row fades in and out; also checked under reduced motion and more
	// contrast (the chips over their own surface).
	tags: ['reduced-motion', 'more-contrast'],
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		const field = p.bubbles()
		const before = field.getBoundingClientRect()

		await userEvent.click(p.input())

		// @spec components/infrastructure/fan/web/route/discovery "Focus opens the chips"
		// @spec components/infrastructure/fan/web/route/discovery "Genre filtering"
		await expect(p.input()).toHaveFocus()
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))
		// The row fades in (M3 enter: effects spring).
		await waitFor(() =>
			expect(p.canvas.getByRole('button', { name: 'Rock' })).toBeVisible(),
		)
		// Directly under the bar, across the column.
		const bar = p.bar().getBoundingClientRect()
		const chips = p.chips().getBoundingClientRect()
		await expect(chips.top).toBe(bar.bottom)
		await expect(chips.width).toBe(
			canvasElement
				.querySelector('[data-testid="progress"]')
				?.getBoundingClientRect().width,
		)
		// Drawn over the progress row, which stays where it was.
		const progress = p.progress().getBoundingClientRect()
		await expect(progress.top).toBe(bar.bottom)
		const atProgress = document.elementFromPoint(
			progress.left + progress.width / 2,
			progress.top + progress.height / 2,
		)
		await expect(p.chips().contains(atProgress)).toBe(true)
		// An opacity fade (M3 enter and exit, effects spring): 200 ms, or
		// the 100 ms fade with no movement that reduced motion keeps.
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		const durations = getComputedStyle(p.chips()).transitionDuration
		await expect(durations.split(', ')[0]).toBe(reduce ? '0.1s' : '0.2s')
		await expect(getComputedStyle(p.chips()).transitionProperty).toMatch(
			/^opacity/,
		)
		// The bubble field is the same element, at the same place and size: it
		// is neither rebuilt nor resized.
		await expect(p.bubbles()).toBe(field)
		await expect(field.getBoundingClientRect()).toEqual(before)
	},
} satisfies Story

/**
 * Tab from the input reaches Reset, then the chips, and the chips stay open;
 * a touch on a chip does not take the focus out of the input first.
 */
export const MovingToAChip = {
	render,
	tags: ['reduced-motion', 'more-contrast'],
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await userEvent.click(p.input())
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))

		// @spec components/infrastructure/fan/web/route/discovery "Moving to a chip keeps the chips open"
		await userEvent.tab()
		await expect(p.reset()).toHaveFocus()
		await expect(isOpen(p.chips())).toBe(true)
		await userEvent.tab()
		const rock = p.canvas.getByRole('button', { name: 'Rock' })
		await expect(rock).toHaveFocus()
		await expect(isOpen(p.chips())).toBe(true)
		await userEvent.tab()
		await expect(p.canvas.getByRole('button', { name: 'Pop' })).toHaveFocus()
		await expect(isOpen(p.chips())).toBe(true)

		// By touch: the press on a chip keeps the focus in the input (Safari
		// does not focus a tapped button), so the chips are still open when
		// the click arrives.
		p.input().focus()
		const press = new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
			pointerType: 'touch',
		})
		rock.dispatchEvent(press)
		await expect(press.defaultPrevented).toBe(true)
		await expect(p.input()).toHaveFocus()
		await expect(isOpen(p.chips())).toBe(true)
		// The chip can still be chosen.
		onSelect.mockClear()
		await userEvent.click(rock)
		await expect(onSelect).toHaveBeenCalledWith('Rock')
	},
} satisfies Story

/** The first character swaps Reset for Clear and closes the chips. */
export const TypingSwapsResetForClear = {
	render,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await userEvent.click(p.input())
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))

		// @spec components/infrastructure/fan/web/route/discovery "Typing swaps Reset for Clear"
		await userEvent.type(p.input(), 'Y')
		await waitFor(() => expect(p.clear()).not.toBeNull())
		await expect(
			p.canvas.queryByRole('button', { name: 'トップアーティストにリセット' }),
		).toBeNull()
		await expect(p.bar().querySelectorAll('button')).toHaveLength(1)
		await expect(isOpen(p.chips())).toBe(false)
		await expect(p.input()).toHaveFocus()
	},
} satisfies Story

/** Clear empties the query; Reset comes back and the fan keeps typing. */
export const ClearingRestoresReset = {
	render,
	parameters: chipsOpenAtEnd,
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
		// The focus stays in the input, and with an empty query the chips open.
		await expect(p.input()).toHaveFocus()
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))
	},
} satisfies Story

/** Choosing a chip takes the focus off the bar and closes the chips. */
export const ChoosingAChip = {
	render,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await userEvent.click(p.input())
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))
		onSelect.mockClear()

		// @spec components/infrastructure/fan/web/route/discovery "Choosing a chip"
		await userEvent.click(p.canvas.getByRole('button', { name: 'Rock' }))
		await expect(onSelect).toHaveBeenCalledWith('Rock')
		await expect(p.input()).not.toHaveFocus()
		await expect(canvasElement.contains(document.activeElement)).toBe(false)
		await waitFor(() => expect(isOpen(p.chips())).toBe(false))
		await waitFor(() => expect(p.badge()).not.toBeNull())
	},
} satisfies Story

/** A genre is active and the chips are closed: Reset's badge shows it. */
export const GenreActive = {
	render,
	parameters: chipsOpenAtEnd,
	args: { activeTag: 'Rock' },
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		// @spec components/infrastructure/fan/web/route/discovery "A genre is active"
		await expect(isOpen(p.chips())).toBe(false)
		const badge = p.badge() as HTMLElement
		await expect(badge).not.toBeNull()
		await expect(badge).toBeVisible()
		// Heard as well as seen: Reset is described by the active genre.
		await expect(p.reset()).toHaveAccessibleDescription('Rock で絞り込み中')
		// A Material 3 small badge: 6 px, inside the 24 px icon's top
		// trailing corner.
		const dot = badge.getBoundingClientRect()
		const icon = (
			p.reset().querySelector('svg-icon') as HTMLElement
		).getBoundingClientRect()
		await expect(dot.width).toBe(6)
		await expect(dot.height).toBe(6)
		await expect(dot.right).toBeCloseTo(icon.right, 0)
		await expect(dot.top).toBeCloseTo(icon.top, 0)
		// The pressed chip, when the chips open.
		p.input().focus()
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))
		await expect(
			p.canvas.getByRole('button', { name: 'Rock' }),
		).toHaveAttribute('aria-pressed', 'true')
	},
} satisfies Story

/** Reset clears the active genre: no chip pressed, no badge. */
export const ResetClearsGenre = {
	render,
	args: { activeTag: 'Rock' },
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await expect(p.badge()).not.toBeNull()
		onReset.mockClear()

		// @spec components/infrastructure/fan/web/route/discovery "Reset clears active genre filter"
		await userEvent.click(p.reset())
		await expect(onReset).toHaveBeenCalledTimes(1)
		await waitFor(() => expect(p.badge()).toBeNull())
		await expect(p.reset()).not.toHaveAttribute('aria-describedby')
		for (const chip of p.chips().querySelectorAll('button')) {
			await expect(chip).toHaveAttribute('aria-pressed', 'false')
		}
		// A press on Reset does not move the focus, so the chips do not
		// open on its way to the click.
		const press = new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
		})
		p.reset().dispatchEvent(press)
		await expect(press.defaultPrevented).toBe(true)
		// Reset leaves the bar: the chips do not open on its tap.
		await expect(isOpen(p.chips())).toBe(false)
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
		onReset.mockClear()
		reset.focus()
		await userEvent.keyboard('{Enter}')
		await expect(onReset).toHaveBeenCalledTimes(1)
	},
} satisfies Story

/** The chips scroll sideways under the bar; Reset stays in sight. */
export const ChipsScroll = {
	render,
	parameters: chipsOpenAtEnd,
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await userEvent.click(p.input())
		await waitFor(() => expect(isOpen(p.chips())).toBe(true))
		const chips = p.chips()

		// @spec components/infrastructure/fan/web/route/discovery "Reset control stays visible while chips scroll"
		await expect(chips.scrollWidth).toBeGreaterThan(chips.clientWidth)
		chips.scrollLeft = chips.scrollWidth
		await waitFor(() => expect(chips.scrollLeft).toBeGreaterThan(0))
		await expect(p.reset()).toBeVisible()
		// The chips scroll inside their own row, under the bar, never over it.
		const bar = p.bar().getBoundingClientRect()
		await expect(chips.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			bar.bottom,
		)
		const reset = p.reset().getBoundingClientRect()
		const atReset = document.elementFromPoint(
			reset.left + reset.width / 2,
			reset.top + reset.height / 2,
		)
		await expect(p.reset().contains(atReset)).toBe(true)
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

/** Reloading: Reset and every chip are disabled. */
export const Loading = {
	render,
	args: { isLoadingTag: true },
	play: async ({ canvasElement }) => {
		const p = parts(canvasElement)
		await expect(p.reset()).toBeDisabled()
		for (const chip of p.chips().querySelectorAll('button')) {
			await expect(chip).toBeDisabled()
		}
	},
} satisfies Story
