import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { bindable, CustomElement, Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'
import { artistHue } from '../../../adapter/view/artist-color'
import {
	SharePreview,
	type SharePreviewRequest,
} from '../../../components/share-preview/share-preview'
import type { Concert } from '../../../entities/concert'
import { IAnalyticsService } from '../../../lib/analytics/analytics-service'
import { IShareDevice } from '../../../lib/share/share-device'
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

/** Opens the preview as Timetable does with nothing marked. */
class Opener {
	@bindable public request!: SharePreviewRequest
	public preview!: SharePreview

	public attached(): void {
		this.preview.open(this.request)
	}
}
const OpenerElement = CustomElement.define(
	{
		name: 'lineup-demo-opener',
		template: '<share-preview component.ref="preview"></share-preview>',
		bindables: ['request'],
		dependencies: [SharePreview],
	},
	Opener,
)

/** The sample where the fan sees it: under the words, in the sheet. */
export const InThePreview: Story = {
	render: () =>
		defineAureliaStory({
			template:
				'<lineup-demo-opener request.bind="request"></lineup-demo-opener>',
			props: {
				request: {
					kind: 'timetable',
					heading: '参戦予定をシェア',
					hashtag: '#2027年参戦予定',
					address: 'https://liverty-music.app/welcome',
					load: async () => ({
						images: [],
						itemCount: 0,
						emptyMessage:
							'2027年に行きたいライブを開いて、チケット販売の通知を受け取ろう。ここに並びます',
						emptyDemo: { component: LineupDemo, model: MODEL },
					}),
					report: () => {},
				} satisfies SharePreviewRequest,
			},
			register: [OpenerElement],
			items: [
				Registration.instance(IAnalyticsService, { capture: () => {} }),
				Registration.instance(IShareDevice, {
					navigator: { canShare: () => true, share: async () => {} },
					download: () => {},
				}),
			],
		}),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(
				canvasElement.querySelector('.lineup-demo[data-ready]'),
			).not.toBeNull(),
		)
		const sheet = canvasElement.querySelector<HTMLElement>('.sheet-body')
		const demo = canvasElement.querySelector<HTMLElement>('.lineup-demo')
		if (!sheet || !demo) throw new Error('the sample is not in the sheet')
		await expect(demo.offsetWidth).toBeLessThanOrEqual(sheet.clientWidth)
		await expect(sheet.scrollWidth).toBe(sheet.clientWidth)
	},
}
