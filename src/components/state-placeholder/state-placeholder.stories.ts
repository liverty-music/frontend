import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, within } from 'storybook/test'

import { expectScreenshot } from '../../../.storybook/screenshot'
import { CircularProgress } from '../../../shared/ui/circular-progress/circular-progress'
import { StatePlaceholder } from './state-placeholder'

const meta = {
	title: 'Components/StatePlaceholder',
	component: StatePlaceholder,
	argTypes: {
		icon: {
			control: 'text',
			description:
				'Optional `svg-icon` name shown above the projected content.',
		},
		loading: {
			control: 'boolean',
			description:
				'Loading/skeleton variant: renders layout-preserving skeleton bars instead of the icon + projected content.',
		},
		rows: {
			control: 'number',
			description: 'Number of skeleton bars rendered in the loading variant.',
		},
		variant: {
			control: 'inline-radio',
			options: ['text', 'item', 'card'],
			description:
				'Shape of each skeleton row: text lines, a list item or a card.',
		},
		label: {
			control: 'text',
			description: 'What a screen reader reads for the pending region.',
		},
	},
	args: { icon: 'bell' },
} satisfies Meta<typeof StatePlaceholder>

export default meta
type Story = StoryObj<typeof meta>

// Empty state with an icon and projected copy.
/** A message longer than a 320 px window: it wraps inside the window margin. */
export const LongMessage = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<div style="inline-size: 320px; display: flex">
					<state-placeholder icon.bind="icon">
						<p data-testid="long">Follow a few artists and their upcoming shows appear here, every one of them.</p>
					</state-placeholder>
				</div>
			`,
			props: args,
			register: [StatePlaceholder],
		}),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector('state-placeholder') as HTMLElement
		const { left, right } = host.getBoundingClientRect()
		const text = within(canvasElement)
			.getByTestId('long')
			.getBoundingClientRect()
		await expect(text.left - left).toBeGreaterThanOrEqual(16)
		await expect(right - text.right).toBeGreaterThanOrEqual(16)
	},
} satisfies Story

export const Empty = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<state-placeholder icon.bind="icon">
					<p>まだフォローしているアーティストがいません</p>
				</state-placeholder>
			`,
			props: args,
			register: [StatePlaceholder],
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Rendering with icon only"
		const canvas = within(canvasElement)
		const icon = canvasElement.querySelector('svg-icon')
		await expect(icon).not.toBeNull()
		await expect(icon).toHaveAttribute('data-size', 'xl')
		const copy = canvas.getByText('まだフォローしているアーティストがいません')
		await expect(copy).toBeInTheDocument()
		// The icon comes first, the projected content below it.
		await expect(
			icon?.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		// Component-level visual regression against a committed baseline (D4/OQ2).
		await expectScreenshot(canvasElement, 'state-placeholder-empty')
	},
} satisfies Story

/**
 * The empty state a route draws: icon, title, message and an action. The
 * shared block (`shared/styles/state-placeholder.css`) colours the icon and
 * the message `on-surface-variant` and the title `on-surface`, centred.
 */
export const WithTitleAndAction = {
	tags: ['japanese'],
	render: (args) =>
		defineAureliaStory({
			template: `
				<state-placeholder icon.bind="icon">
					<h2 class="[ state-placeholder-title ] [ md-typescale-title-large ]">まだフォローしているアーティストがいません</h2>
					<p class="md-typescale-body-medium">アーティストを探してフォローすると、ここにライブが並びます</p>
					<a href="#" class="[ button ] [ state-layer ]">アーティストを探す</a>
				</state-placeholder>
			`,
			props: args,
			register: [StatePlaceholder],
		}),
	args: { icon: 'music' },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const block = canvasElement.querySelector<HTMLElement>('.state-placeholder')
		if (!block) throw new Error('no state-placeholder')
		const role = (name: string) => {
			const probe = document.createElement('span')
			probe.style.color = `var(${name})`
			block.append(probe)
			const color = getComputedStyle(probe).color
			probe.remove()
			return color
		}
		const variant = role('--md-sys-color-on-surface-variant')
		const icon = canvasElement.querySelector('svg-icon') as HTMLElement
		await expect(getComputedStyle(icon).color).toBe(variant)
		await expect(getComputedStyle(canvas.getByRole('heading')).color).toBe(
			role('--md-sys-color-on-surface'),
		)
		await expect(
			getComputedStyle(
				canvas.getByText(
					'アーティストを探してフォローすると、ここにライブが並びます',
				),
			).color,
		).toBe(variant)
		await expect(getComputedStyle(block).textAlign).toBe('center')
		await expect(canvas.getByRole('link')).toBeInTheDocument()
		await expectScreenshot(canvasElement, 'state-placeholder-title-action')
	},
} satisfies Story

/**
 * The empty screens of the Timetable, for a fan and for a guest, and of
 * Discovery's Concerts view, with the app's own copy on a 320 px phone. My
 * Artists and Notifications show theirs in their route stories.
 */
export const EmptyScreens = {
	globals: { viewport: { value: 'mobile1' } },
	render: () =>
		defineAureliaStory({
			template: `
				<state-placeholder repeat.for="screen of screens" icon="clock">
					<p t.bind="screen + '.title'" class="[ state-placeholder-title ] [ md-typescale-title-large ]"></p>
					<p t.bind="screen + '.subtitle'" class="md-typescale-body-medium"></p>
				</state-placeholder>
			`,
			props: {
				screens: [
					'timetable.empty',
					'timetable.guestEmpty',
					'discoveryConcerts.empty',
				],
			},
			register: [StatePlaceholder],
		}),
	play: async ({ canvasElement }) => {
		const texts = [...canvasElement.querySelectorAll('p')]
		await expect(texts.map((p) => p.textContent)).toEqual([
			'新しいライブが見つかったら、すぐここに並べるね',
			'フォローを増やすと、タイムテーブルがもっとにぎやかになるよ',
			'タイムテーブル、準備中…',
			'好きなアーティストをフォローすると、ここにライブが集まってくるよ',
			'このエリア・期間には、ライブが見つからなかった…',
			'期間を広げるか、別のエリアで探してみて！',
		])
	},
} satisfies Story

// Without an icon, only the projected content renders.
export const NoIcon = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<state-placeholder icon.bind="icon">
					<p>該当するライブが見つかりませんでした</p>
				</state-placeholder>
			`,
			props: args,
			register: [StatePlaceholder],
		}),
	args: { icon: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "No icon"
		const canvas = within(canvasElement)
		await expect(canvasElement.querySelector('svg-icon')).toBeNull()
		await expect(
			canvas.getByText('該当するライブが見つかりませんでした'),
		).toBeInTheDocument()
	},
} satisfies Story

// Pages project their own content, including a progress indicator.
export const WithProgress = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<state-placeholder icon.bind="icon">
					<circular-progress></circular-progress>
					<p>読み込んでいます</p>
				</state-placeholder>
			`,
			props: args,
			register: [StatePlaceholder, CircularProgress],
		}),
	args: { icon: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Custom content via slot"
		const canvas = within(canvasElement)
		const center = canvasElement.querySelector('.state-placeholder')
		await expect(center).not.toBeNull()
		const bar = canvas.getByRole('progressbar')
		await expect(center?.contains(bar)).toBe(true)
		await expect(
			within(center as HTMLElement).getByText('読み込んでいます'),
		).toBeInTheDocument()
	},
} satisfies Story

// Loading/skeleton variant — layout-preserving shimmer bars (the M3 skeleton
// primitive). Exercises the global `.skeleton` utility (shimmer + tokens),
// which only renders because the preview loads the global style layer.
export const Loading = {
	render: (args) =>
		defineAureliaStory({
			template: `<state-placeholder loading.bind="loading" rows.bind="rows"></state-placeholder>`,
			props: args,
			register: [StatePlaceholder],
		}),
	args: { loading: true, rows: 3 },
	play: async ({ canvasElement }) => {
		// Skeleton bars are present and match the requested row count. No visual
		// screenshot here: the `.skeleton` shimmer animates (background-position),
		// so a pixel baseline would be non-deterministic/flaky. Layout + a11y are
		// asserted instead; axe (via the shared annotations) covers contrast.
		const bars = canvasElement.querySelectorAll('.skeleton.skeleton-row')
		await expect(bars.length).toBe(3)
	},
} satisfies Story

/** The height each shape of skeleton row takes, in px at the default text size. */
const ROW_HEIGHT = { text: 16, item: 72, card: 128 } as const

/**
 * Each shape of row takes the room of what loads: a list item or a card is a
 * full-width block of its own height, and the region is named for a screen
 * reader by the screen's own loading text. Not screenshotted (the shimmer
 * animates).
 */
export const LoadingShapes = {
	render: () =>
		defineAureliaStory({
			template: `
				<div style="inline-size: 343px; display: grid; gap: 24px">
					<state-placeholder data-shape="item" loading.bind="true" variant="item" rows="2" label="通知を読み込んでいます"></state-placeholder>
					<state-placeholder data-shape="card" loading.bind="true" variant="card" rows="2" label="チケットを読み込んでいます"></state-placeholder>
				</div>
			`,
			register: [StatePlaceholder],
		}),
	play: async ({ canvasElement }) => {
		for (const shape of ['item', 'card'] as const) {
			const host = canvasElement.querySelector(
				`[data-shape="${shape}"]`,
			) as HTMLElement
			const rows = [...host.querySelectorAll<HTMLElement>('.skeleton-row')]
			await expect(rows).toHaveLength(2)
			for (const row of rows) {
				await expect(row.getBoundingClientRect().height).toBe(ROW_HEIGHT[shape])
				// A full-width block, not a line of a text list.
				await expect(row.getBoundingClientRect().width).toBeGreaterThan(300)
			}
		}
		await expect(
			within(canvasElement).getByText('通知を読み込んでいます'),
		).toBeInTheDocument()
	},
} satisfies Story
