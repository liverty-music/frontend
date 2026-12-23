import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { expectTargets } from '../../../.storybook/target-size'
import { OnboardingProgress } from './onboarding-progress'

const meta = {
	title: 'Components/OnboardingProgress',
	component: OnboardingProgress,
	argTypes: {
		value: {
			control: { type: 'range', min: 0, max: 1, step: 0.01 },
			description:
				'Readiness of the onboarding timetable from 0 to 1; at 1 the progress becomes the link to the Timetable.',
		},
	},
	args: { value: 0 },
	// Discovery renders it at the trailing end of the page header; the
	// narrowest phone (320 px) is where the header has the least room.
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof OnboardingProgress>

export default meta
type Story = StoryObj<typeof meta>

/** At the header's trailing end, in a 32 px title line with 12 px padding. */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="display: flex; justify-content: end; padding: 12px">
			<onboarding-progress value.bind="value"></onboarding-progress>
		</div>`,
		props: args,
		register: [OnboardingProgress],
	})

function meter(canvasElement: HTMLElement) {
	return within(canvasElement).getByRole('progressbar', {
		name: 'タイムテーブル完成まで',
	})
}

/** The progress is no taller than the page header's 32 px title line. */
function expectFitsTitleLine(canvasElement: HTMLElement) {
	const progress = canvasElement.querySelector('onboarding-progress')
	if (!progress) throw new Error('no progress')
	return expect(progress.getBoundingClientRect().height).toBeLessThanOrEqual(32)
}

/** No follow yet: an empty ring, 「完成まで」 and 0%. */
export const Empty = {
	render,
	args: { value: 0 },
	play: async ({ canvasElement }) => {
		await expect(meter(canvasElement)).toHaveAttribute('aria-valuenow', '0')
		const canvas = within(canvasElement)
		await expect(canvas.getByText('完成まで')).toBeVisible()
		await expect(canvas.getByText('0%')).toBeVisible()
		await expectFitsTitleLine(canvasElement)
	},
} satisfies Story

/** One follow with a found concert: 33 percent, the sheen moving under motion. */
export const OneThird = {
	tags: ['reduced-motion'],
	render,
	args: { value: 1 / 3 },
	play: async ({ canvasElement }) => {
		const bar = meter(canvasElement)
		await expect(bar).toHaveAttribute('aria-valuenow', '33')
		await expect(within(canvasElement).getByText('33%')).toBeVisible()
		const fill = canvasElement.querySelector('.onboarding-progress-fill')
		if (!fill) throw new Error('no fill')
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		// The sheen moves on the compositor: a transformed band over the fill.
		const sheen = getComputedStyle(fill, '::before')
		await expect(sheen.animationName).toBe(reduced ? 'none' : 'progress-sheen')
		await expect(getComputedStyle(fill).animationName).toBe('none')
	},
} satisfies Story

/** Two follows with found concerts and one without: 87 percent. */
export const NearlyReady = {
	render,
	args: { value: 2 / 3 + 1 / 5 },
	play: async ({ canvasElement }) => {
		await expect(meter(canvasElement)).toHaveAttribute('aria-valuenow', '87')
		await expect(within(canvasElement).getByText('87%')).toBeVisible()
		await expectFitsTitleLine(canvasElement)
	},
} satisfies Story

/** Every follow moves the ring; a button here stands in for a follow. */
export const Filling = {
	render: () =>
		defineAureliaStory({
			template: `
				<onboarding-progress value.bind="value"></onboarding-progress>
				<button type="button" class="[ button ] [ state-layer ]" click.trigger="follow()">Follow one more</button>
			`,
			props: {
				value: 0,
				follow(this: { value: number }) {
					this.value = Math.min(1, this.value + 0.2)
				},
			},
			register: [OnboardingProgress],
		}),
	play: async ({ canvasElement }) => {
		await userEvent.click(
			within(canvasElement).getByRole('button', { name: 'Follow one more' }),
		)
		await waitFor(() =>
			expect(meter(canvasElement)).toHaveAttribute('aria-valuenow', '20'),
		)
	},
} satisfies Story

/** Ready: the progress is the one action that opens the Timetable. */
export const Ready = {
	tags: ['reduced-motion'],
	render,
	args: { value: 1 },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const link = canvas.getByRole('link', {
			name: '完成しました！ タイムテーブルを見る',
		})
		await expect(link).toHaveAttribute('href', '/timetable')
		await expect(canvas.queryByRole('progressbar')).toBeNull()
		await expectFitsTitleLine(canvasElement)
		// The box fits the title line; the tap still takes a 48 px square.
		await waitFor(() => expectTargets(canvasElement, 'a'))
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		await expect(getComputedStyle(link).animationName).toBe(
			reduced ? 'none' : 'ready-turn',
		)
	},
} satisfies Story

/** Ready on the tier list story: 「次へ」 leads to the Tier view. */
export const ReadyOnTheTierStory = {
	render: (args) =>
		defineAureliaStory({
			template: `<div style="display: flex; justify-content: end; padding: 12px">
				<onboarding-progress value.bind="value" tier-story.bind="true"></onboarding-progress>
			</div>`,
			props: args,
			register: [OnboardingProgress],
		}),
	args: { value: 1 },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/discovery "A friend from a tier list"
		const link = within(canvasElement).getByRole('link', {
			name: '次へ Tier 表を作る',
		})
		await expect(link).toHaveAttribute('href', '/my-artists?view=tier')
		await expect(link).toHaveTextContent('次へ')
		await expectFitsTitleLine(canvasElement)
		await waitFor(() => expectTargets(canvasElement, 'a'))
	},
} satisfies Story
