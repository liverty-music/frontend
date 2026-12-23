import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor } from 'storybook/test'

import { CoachMark } from './coach-mark'

const MESSAGE = 'カードをタップして、\nチケットや会場をチェック'
const SPOKEN = 'カードをタップして、チケットや会場をチェック'

const meta = {
	title: 'Components/CoachMark',
	component: CoachMark,
	argTypes: {
		message: { control: 'text', description: 'The words on the wall.' },
		targetSelector: {
			control: 'text',
			description: 'CSS selector of the element the tutorial lights.',
		},
	},
	args: { message: MESSAGE, targetSelector: '#coach-target' },
} satisfies Meta<typeof CoachMark>

export default meta
type Story = StoryObj<typeof meta>

/**
 * A page with a target near the top, and a control under the dimmed area to
 * show that taps there reach the page.
 */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `
		<div lang="ja">
			<a id="coach-target" href="#coach-link-followed"
				style="position: fixed; inset-block-start: 80px; inset-inline-start: 80px;">
				ライブカード
			</a>
			<button id="page-under" type="button"
				style="position: fixed; inset-block-start: 200px; inset-inline-start: 24px;">
				ページのボタン
			</button>
			<coach-mark
				target-selector.bind="targetSelector"
				message.bind="message"
				if.bind="active"
				on-tap.bind="() => active = false"
				on-dismiss.bind="() => active = false">
			</coach-mark>
		</div>`,
		props: { ...args, active: true },
		register: [CoachMark],
	})

function one(root: HTMLElement, selector: string): HTMLElement {
	const el = root.querySelector<HTMLElement>(selector)
	if (!el) throw new Error(`${selector} missing`)
	return el
}

async function shown(root: HTMLElement): Promise<HTMLElement> {
	return waitFor(() => {
		const screen = one(root, '.tutorial-screen')
		if (!screen.matches(':popover-open')) throw new Error('not open yet')
		one(screen, 'tutorial-rig .visually-hidden')
		return screen
	})
}

async function gone(root: HTMLElement): Promise<void> {
	await waitFor(() =>
		expect(root.querySelector('tutorial-rig')).not.toBeInTheDocument(),
	)
}

/** The element a real tap at the centre of `el` would land on. */
function hitAt(el: Element): Element | null {
	const r = el.getBoundingClientRect()
	return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
}

export const Active = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/welcome "The demo's guide appears after 5 seconds"
		const screen = await shown(canvasElement)
		const target = one(canvasElement, '#coach-target')
		// The dim layer around the card, which takes no tap.
		const spot = one(screen, '.tutorial-spot')
		await expect(getComputedStyle(spot).boxShadow).not.toBe('none')
		await expect(getComputedStyle(spot).pointerEvents).toBe('none')
		const around = spot.getBoundingClientRect()
		const card = target.getBoundingClientRect()
		await expect(around.left).toBeLessThan(card.left)
		await expect(around.bottom).toBeGreaterThan(card.bottom)
		// The wall does not cover the card.
		await expect(
			one(screen, '.tutorial-wall').getBoundingClientRect().top,
		).toBeGreaterThan(card.bottom)
		// The words describe the card to a screen reader.
		await expect(target).toHaveAccessibleDescription(SPOKEN)
	},
} satisfies Story

export const TargetTap = {
	render,
	play: async ({ canvasElement }) => {
		await shown(canvasElement)
		const link = one(canvasElement, '#coach-target')
		// @spec components/infrastructure/fan/web/route/welcome "Target tap performs the target's own action"
		await expect(hitAt(link)).toBe(link)
		const clicks: boolean[] = []
		const record = (e: MouseEvent): void => {
			clicks.push(!e.defaultPrevented)
			e.preventDefault()
		}
		window.addEventListener('click', record)
		try {
			await userEvent.click(link)
		} finally {
			window.removeEventListener('click', record)
		}
		await expect(clicks).toEqual([true])
		await gone(canvasElement)
	},
} satisfies Story

export const OutsideTap = {
	render,
	play: async ({ canvasElement }) => {
		await shown(canvasElement)
		const under = one(canvasElement, '#page-under')
		let pageTaps = 0
		under.addEventListener('click', () => {
			pageTaps++
		})
		// @spec components/infrastructure/fan/web/route/welcome "The demo's guide closes on a tap or on leaving"
		await expect(hitAt(under)).toBe(under)
		await userEvent.click(under)
		await expect(pageTaps).toBe(1)
		await gone(canvasElement)
	},
} satisfies Story

/** The spans of the wall that draw `word`, one per character. */
function charsOf(screen: HTMLElement, word: string): HTMLElement[] {
	const chars = [...screen.querySelectorAll<HTMLElement>('.tutorial-char')]
	const start = chars
		.map((c) => c.textContent)
		.join('')
		.indexOf(word)
	if (start < 0) throw new Error(`${word} is not on the wall`)
	return chars.slice(start, start + word.length)
}

/** The rows the characters are laid out on, whatever their entry motion. */
const rows = (chars: HTMLElement[]): number =>
	new Set(chars.map((c) => c.offsetTop)).size

/**
 * A line too long for the wall wraps between phrases. Walked through the widths
 * of small phones, so the wrap point passes over each word of the message.
 */
export const JapaneseWrap = {
	render,
	args: { message: SPOKEN },
	globals: { viewport: { value: 'mobile1' } },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/guide-moment "Japanese message breaks at phrase boundaries"
		const screen = await shown(canvasElement)
		const rig = one(screen, 'tutorial-rig')
		const everything = () => [
			...screen.querySelectorAll<HTMLElement>('.tutorial-char'),
		]
		const split: string[] = []
		for (let width = 320; width >= 240; width -= 8) {
			rig.style.maxInlineSize = `${width}px`
			// It wraps onto two lines or more.
			await expect(rows(everything())).toBeGreaterThan(1)
			for (const word of ['カード', 'タップ', 'チケット', '会場', 'チェック']) {
				if (rows(charsOf(screen, word)) > 1) split.push(`${word} at ${width}`)
			}
		}
		await expect(split).toEqual([])
	},
} satisfies Story
