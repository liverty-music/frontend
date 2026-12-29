import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { ArtistSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { SeriesSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { create } from '@bufbuild/protobuf'
import { Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import { IConcertClient } from '../services/concert-client'
import { canvasOf, consoleStoryParameters } from '../ui/story-support'
import { SameConcertQuestion } from './same-concert-question'

function concert(id: string, hours?: number) {
	return {
		event: create(EventSchema, {
			id: { value: id },
			...(hours === undefined
				? {}
				: { startTime: { value: { hours, minutes: 0 } } }),
		}),
		series: create(SeriesSchema, { title: { value: 'XX TOUR 2027' } }),
		artists: [create(ArtistSchema, { name: { value: 'Band A' } })],
	}
}

/** The question for a date at Zepp Haneda, over a fake ConcertClient. */
function question(
	found: () => Promise<ReturnType<typeof concert>[]>,
	props: { startTime?: string; answer?: string; submitted?: boolean } = {},
) {
	return () =>
		defineAureliaStory({
			template: `
				<div style="padding:16px; max-width:600px">
					<same-concert-question
						place-id="ChIJ-haneda" date="2027-03-01"
						start-time.bind="startTime" answer.bind="answer" submitted.bind="submitted"
					></same-concert-question>
				</div>
			`,
			props: { startTime: '', answer: '', submitted: false, ...props },
			register: [SameConcertQuestion],
			items: [Registration.instance(IConcertClient, { listByPlace: found })],
		})
}

const meta = {
	title: 'Console/SameConcertQuestion',
	component: SameConcertQuestion,
	parameters: consoleStoryParameters,
} satisfies Meta<typeof SameConcertQuestion>

export default meta
type Story = StoryObj<typeof meta>

/** The discovered concert has no start time: only この公演です can be chosen. */
export const StartTimeUnknown = {
	render: question(async () => [concert('e-1')]),
	play: async ({ canvasElement }) => {
		const canvas = canvasOf(canvasElement)
		await waitFor(() =>
			expect(
				canvas.getByRole('radio', { name: '別の公演です' }).element(),
			).toBeDisabled(),
		)
	},
} satisfies Story

/** Two shows on a day, with the first one chosen. */
export const Confirmed = {
	render: question(async () => [concert('e-1', 13), concert('e-2', 18)], {
		startTime: '18:00',
		answer: 'e-2',
	}),
	play: async ({ canvasElement }) => {
		const canvas = canvasOf(canvasElement)
		await waitFor(() =>
			expect(
				canvas.getByRole('radio', { name: /18:00/ }).element(),
			).toBeChecked(),
		)
	},
} satisfies Story

/** A save was attempted before the member answered. */
export const Unanswered = {
	render: question(async () => [concert('e-1')], { submitted: true }),
} satisfies Story

/** The concerts there could not be read. */
export const LoadFailed = {
	render: question(async () => {
		throw new Error('unreachable')
	}),
} satisfies Story
