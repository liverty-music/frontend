import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import type { Concert } from '../../entities/concert'
import type { MyArtist } from '../../routes/my-artists/my-artists-route'
import { TierView } from '../../routes/my-artists/tier-view/tier-view'
import { IAnimationPreference } from '../../services/animation-preference'
import { IGuideService } from '../../services/guide-service'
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
		// The shared axe check measures the name and the location label of every card.
		// @spec components/infrastructure/fan/web/global/timetable-grid "Artist name is readable on every hue"
		// The name is as small as it gets, 14 px, the case the halo has to carry.
		const name = canvasElement.querySelector<HTMLElement>('.artist-name')
		if (!name) throw new Error('no artist name')
		await expect(Number.parseFloat(getComputedStyle(name).fontSize)).toBe(14)
	},
} satisfies Story

const vaundy = {
	artist: { id: 'vaundy', name: 'Vaundy', mbid: '' },
	hype: 'nearby',
	hue: 210,
} as unknown as MyArtist

/**
 * An artist's card in the Tier view and its unmatched card on the Timetable are
 * filled from the same set of colours.
 */
export const OneArtistOneSetOfColours = {
	render: () =>
		defineAureliaStory({
			// In edit mode, so that the view needs no share button and its services.
			template: `<div style="inline-size: 20rem; block-size: 32rem; display: flex; flex-direction: column">
				<tier-view artists.bind="artists" editing.bind="true"></tier-view>
			</div>
			<div style="inline-size: 10rem; container-type: inline-size">
				<concert-card event.bind="event" lane.bind="'nearby'" readonly.bind="true"></concert-card>
			</div>`,
			props: {
				artists: [vaundy],
				event: makeEvent('Vaundy', vaundy.hue, false),
			},
			register: [ConcertCard, TierView],
			items: [
				Registration.instance(IGuideService, {
					current: null,
					lineShown: false,
				}),
				Registration.instance(IAnimationPreference, { reducedMotion: true }),
			],
		}),
	play: async ({ canvasElement }) => {
		const find = (selector: string) =>
			waitFor(() => {
				const found = canvasElement.querySelector<HTMLElement>(selector)
				if (!found) throw new Error(`no ${selector}`)
				return found
			})
		const tierCard = await find('tier-view .tier-artist')
		const timetableCard = await find('.concert-card')

		// @spec components/infrastructure/fan/web/global/design-tokens "One artist, one set of colours"
		// @spec components/infrastructure/fan/web/route/my-artists "One artist, one colour across views"
		const fill = (card: HTMLElement) =>
			getComputedStyle(card).backgroundImage.match(/oklch\([^)]*\)/g)
		await expect(fill(timetableCard)).toHaveLength(2)
		await expect(fill(tierCard)).toEqual(fill(timetableCard))
	},
} satisfies Story
