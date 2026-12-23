import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, within } from 'storybook/test'

import { composite, contrast } from '../../../.storybook/contrast'
import { OnboardingProgressMeter } from './onboarding-progress-meter'

const meta = {
	title: 'Components/OnboardingProgressMeter',
	component: OnboardingProgressMeter,
	argTypes: {
		percent: {
			control: { type: 'range', min: 0, max: 100, step: 1 },
			description: 'How full the ring is, from 0 to 100.',
		},
		rise: {
			control: { type: 'inline-radio' },
			options: [0, 1],
			description:
				'Alternates with every rise of the value; a change flares the spark.',
		},
		label: {
			control: 'text',
			description: 'The accessible name of the progress bar.',
		},
	},
	args: { percent: 0, rise: 0, label: 'Progress' },
} satisfies Meta<typeof OnboardingProgressMeter>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<onboarding-progress-meter
			percent.bind="percent"
			rise.bind="rise"
			label.bind="label"
		></onboarding-progress-meter>`,
		props: args,
		register: [OnboardingProgressMeter],
	})

/** No follow yet: an empty groove, the spark hidden. */
export const Empty = {
	render,
	args: { percent: 0 },
	play: async ({ canvasElement }) => {
		const bar = within(canvasElement).getByRole('progressbar', {
			name: 'Progress',
		})
		await expect(bar).toHaveAttribute('aria-valuenow', '0')
		// @spec components/infrastructure/fan/web/global/design-tokens "Control boundaries reach 3:1"
		// The empty groove shows the ring's full length: 3:1 on the surface.
		// What is painted behind the ring: the nearest ancestor with a fill.
		let painted: Element | null = bar.parentElement
		while (
			painted &&
			getComputedStyle(painted).backgroundColor === 'rgba(0, 0, 0, 0)'
		) {
			painted = painted.parentElement
		}
		const behind = getComputedStyle(painted ?? document.body).backgroundColor
		const groove = bar.querySelector('.onboarding-progress-groove')
		if (!groove) throw new Error('no groove')
		const edge = getComputedStyle(groove).backgroundColor
		await expect(
			contrast(composite(behind, edge), composite(behind)),
		).toBeGreaterThanOrEqual(3)
		const spark = canvasElement.querySelector('.onboarding-progress-spark')
		if (!spark) throw new Error('no spark')
		await expect(getComputedStyle(spark).opacity).toBe('0')
	},
} satisfies Story

/** Part filled: the light runs clockwise to 60 percent, the spark at its end. */
export const Partial = {
	render,
	args: { percent: 60, rise: 1 },
	play: async ({ canvasElement }) => {
		const bar = within(canvasElement).getByRole('progressbar')
		await expect(bar.style.getPropertyValue('--progress')).toBe('60')
		// A ring that fits the header's 32 px title line.
		const box = bar.getBoundingClientRect()
		await expect(box.width).toBe(28)
		await expect(box.height).toBe(28)
		const spark = canvasElement.querySelector('.onboarding-progress-spark')
		if (!spark) throw new Error('no spark')
		await expect(spark).toHaveAttribute('data-rise', '1')
	},
} satisfies Story
