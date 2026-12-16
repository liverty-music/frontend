import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor } from 'storybook/test'
import { artistHue } from '../../../adapter/view/artist-color'
import type { Concert } from '../../../entities/concert'
import { LineupDemo, type LineupDemoModel } from './lineup-demo'

const EVENT: Concert = {
	id: 'ev-1',
	artistName: 'Vaundy',
	artistId: 'artist-1',
	performers: [{ id: 'artist-1', name: 'Vaundy' }],
	venueName: 'さいたまスーパーアリーナ',
	locationLabel: '埼玉',
	date: new Date(2027, 2, 15),
	startTime: '18:00',
	title: 'Tour',
	sourceUrl: 'https://example.com',
	isFirstParty: false,
	hypeLevel: 'nearby',
	matched: false,
	artistHue: artistHue('Vaundy'),
}

const MODEL: LineupDemoModel = {
	event: EVENT,
	image: {
		lineup: {
			year: 2027,
			more: 0,
			concerts: [
				{
					artist: 'Vaundy',
					hue: artistHue('Vaundy'),
					level: 'nearby',
					paid: false,
					month: 3,
					day: 15,
					venue: 'さいたまスーパーアリーナ',
				},
			],
		},
		text: {
			title: ['参戦', '予定'],
			chasing: 'チケット狙い中',
			more: (count) => `ほか${count}件`,
		},
	},
}

/**
 * The sample under the empty live lineup preview's words: the fan's next
 * concert, its notification button pressed, and the poster it then appears on.
 */
const meta: Meta = {
	title: 'Timetable/LineupDemo',
	globals: { viewport: { value: 'mobile1' } },
}

export default meta
type Story = StoryObj

export const Sample: Story = {
	render: () =>
		defineAureliaStory({
			template:
				'<au-compose component.bind="component" model.bind="model"></au-compose>',
			props: { component: LineupDemo, model: MODEL },
		}),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(
				canvasElement.querySelector<HTMLImageElement>('.lineup-demo-poster')
					?.naturalWidth,
			).toBe(1080),
		)
		// A picture only: nothing in it can be pressed or read.
		const demo = canvasElement.querySelector<HTMLElement>('.lineup-demo')
		await expect(demo?.inert).toBe(true)
		await expect(demo?.getAttribute('aria-hidden')).toBe('true')
		// The round ends on the pressed button, the finger gone.
		for (const animation of demo?.getAnimations({ subtree: true }) ?? []) {
			animation.finish()
		}
		const opacity = (selector: string) =>
			getComputedStyle(canvasElement.querySelector(selector) as Element).opacity
		await expect(opacity('.lineup-demo-before')).toBe('0')
		await expect(opacity('.lineup-demo-finger')).toBe('0')
		await expect(opacity('.lineup-demo-poster')).toBe('1')
	},
}
