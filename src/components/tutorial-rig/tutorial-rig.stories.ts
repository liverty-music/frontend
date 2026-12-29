import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import ja from '../../locales/ja/translation.json'
import { IAudioEngine } from '../../services/audio-engine'
import { TutorialRig } from './tutorial-rig'

/** Every line the fan app puts on the wall, in Japanese. */
const LINES = [
	ja.guide.discoveryFollow,
	ja.guide.discoverySwap,
	ja.guide.concertsFilter,
	ja.guide.sheetNotify,
	ja.guide.myArtistsTier,
	ja.homeAreaPrompt.timetable,
	ja.welcome.demo.coachMark,
]

const meta = {
	title: 'Components/TutorialRig',
	component: TutorialRig,
	argTypes: {
		text: {
			control: 'text',
			description: 'The words; a newline is a new row.',
		},
	},
	args: { text: ja.guide.myArtistsTier },
} satisfies Meta<typeof TutorialRig>

export default meta
type Story = StoryObj<typeof meta>

const played = { notes: 0, flourishes: 0 }
const audio = {
	muted: false,
	volume: 1,
	unlock() {},
	prepare() {},
	holdCreation: () => () => {},
	playTutorialNote: () => {
		played.notes++
	},
	playTutorialFlourish: () => {
		played.flourishes++
	},
}

const render: Story['render'] = (args) => {
	played.notes = 0
	played.flourishes = 0
	return defineAureliaStory({
		template:
			'<div lang="ja"><tutorial-rig text.bind="text"></tutorial-rig></div>',
		props: { ...args },
		register: [TutorialRig],
		items: [Registration.instance(IAudioEngine, audio)],
	})
}

const all = (root: HTMLElement, selector: string): HTMLElement[] => [
	...root.querySelectorAll<HTMLElement>(selector),
]
const lit = (root: HTMLElement) =>
	all(root, '.tutorial-char[data-on="true"]').length

export const Appearing = {
	render,
	play: async ({ canvasElement }) => {
		const total = ja.guide.myArtistsTier.replaceAll('\n', '').length
		await waitFor(() => expect(lit(canvasElement)).toBeGreaterThan(0))
		// @spec components/infrastructure/fan/web/global/guide-moment "The line appears character by character"
		await expect(lit(canvasElement)).toBeLessThan(total)
		await waitFor(() => expect(lit(canvasElement)).toBe(total))
		// The equalizer goes on moving once the whole line is shown.
		const bar = all(canvasElement, '.tutorial-equalizer > span')[0]
		await expect(getComputedStyle(bar).animationName).toBe('tutorial-bar')
		await expect(bar.getAnimations()[0].playState).toBe('running')
		// It moves by `scale` alone: a change of height would lay the card out
		// again on every frame.
		const moved = (bar.getAnimations()[0].effect as KeyframeEffect)
			.getKeyframes()
			.flatMap((k) => Object.keys(k))
			.filter(
				(p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p),
			)
		await expect(new Set(moved)).toEqual(new Set(['scale']))
		// @spec components/infrastructure/fan/web/global/guide-moment "Notes follow the characters"
		await waitFor(() => expect(played.flourishes).toBe(1))
		const sounding = ja.guide.myArtistsTier.replace(/[\s！]/g, '').length
		await expect(played.notes).toBe(sounding)
	},
} satisfies Story

export const TapShowsAll = {
	render,
	play: async ({ canvasElement }) => {
		const wall = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLElement>('.tutorial-wall')
			if (!el) throw new Error('no wall yet')
			return el
		})
		// @spec components/infrastructure/fan/web/global/guide-moment "A tap shows the whole line"
		await userEvent.click(wall)
		await waitFor(() =>
			expect(lit(canvasElement)).toBe(
				all(canvasElement, '.tutorial-char').length,
			),
		)
		await expect(played.flourishes).toBe(1)
	},
} satisfies Story

export const ReducedMotion = {
	tags: ['reduced-motion'],
	render,
	play: async ({ canvasElement }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		await waitFor(() =>
			expect(all(canvasElement, '.tutorial-char').length).toBeGreaterThan(0),
		)
		if (!reduce) return
		// @spec components/infrastructure/fan/web/global/guide-moment "Reduced motion"
		await expect(lit(canvasElement)).toBe(
			all(canvasElement, '.tutorial-char').length,
		)
		await expect(canvasElement.getAnimations({ subtree: true })).toHaveLength(0)
		await expect(played.notes).toBe(0)
	},
} satisfies Story

/** Every Japanese line on a 320 px phone: no row wraps, so no word is split. */
export const JapaneseRowsOnAPhone = {
	globals: { viewport: { value: 'mobile1' } },
	render: () =>
		defineAureliaStory({
			template: `
			<div lang="ja">
				<tutorial-rig repeat.for="line of lines" text.bind="line"></tutorial-rig>
			</div>`,
			props: { lines: LINES },
			register: [TutorialRig],
			items: [Registration.instance(IAudioEngine, audio)],
		}),
	play: async ({ canvasElement }) => {
		const rows = await waitFor(() => {
			const found = all(canvasElement, '.tutorial-line')
			if (found.length < LINES.length) throw new Error('not drawn yet')
			return found
		})
		// @spec components/infrastructure/fan/web/global/guide-moment "Japanese message breaks at phrase boundaries"
		for (const row of rows) {
			const tops = new Set(
				all(row, '.tutorial-word').map((word) => word.offsetTop),
			)
			await expect([row.textContent?.trim(), tops.size]).toEqual([
				row.textContent?.trim(),
				1,
			])
		}
	},
} satisfies Story
