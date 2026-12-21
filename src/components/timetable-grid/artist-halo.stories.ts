import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor } from 'storybook/test'
import type { Concert } from '../../entities/concert'
import { ConcertCard } from './concert-card'

const NAMES = ['Ado', 'ずっと真夜中でいいのに。']
const HUES = Array.from({ length: 24 }, (_, i) => i * 15)

function makeEvent(name: string, hue: number, matched: boolean): Concert {
	return {
		id: `ev-${hue}-${matched}-${name}`,
		artistName: name,
		artistId: `artist-${hue}`,
		performers: [{ id: '', name }],
		venueName: 'Zepp DiverCity',
		locationLabel: '東京',
		date: new Date('2026-07-15T19:00:00+09:00'),
		startTime: '19:00',
		title: 'Summer Live 2026',
		sourceUrl: 'https://example.com',
		isFirstParty: false,
		hypeLevel: 'home',
		matched,
		artistHue: hue,
	}
}

// One unmatched and one matched card for each sampled hue and name. The
// cards sit in a lane-sized container so the name takes its smallest size, 14 px.
const events = HUES.flatMap((hue) =>
	NAMES.flatMap((name) => [
		makeEvent(name, hue, false),
		makeEvent(name, hue, true),
	]),
)

const meta = {
	title: 'TimetableGrid/ArtistHalo',
	component: ConcertCard,
} satisfies Meta<typeof ConcertCard>

export default meta
type Story = StoryObj<typeof meta>

/**
 * White names on the card fill and the lit fill of hues 0 to 345 in steps of
 * 15. The shared axe check, which fails on a violation, is the assertion: it
 * reads the halo as design.md decision 6 describes.
 */
export const ArtistNameIsReadableOnEveryHue = {
	render: () =>
		defineAureliaStory({
			template: `<div class="hue-grid" style="display: flex; flex-wrap: wrap; gap: 8px; max-inline-size: 100%">
				<div repeat.for="event of events" style="inline-size: 10rem; container-type: inline-size">
					<concert-card event.bind="event" lane.bind="'nearby'" readonly.bind="true"></concert-card>
				</div>
			</div>`,
			props: { events },
			register: [ConcertCard],
		}),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.concert-card')).toHaveLength(
				events.length,
			),
		)
		// The name is as small as it gets, 14 px, the case the halo has to carry.
		const name = canvasElement.querySelector<HTMLElement>('.artist-name')
		if (!name) throw new Error('no artist name')
		await expect(Number.parseFloat(getComputedStyle(name).fontSize)).toBe(14)
	},
} satisfies Story
