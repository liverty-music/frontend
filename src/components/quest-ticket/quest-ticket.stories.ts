import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor, within } from 'storybook/test'

import { QUEST_KINDS, type QuestKind } from '../../entities/quest'
import { QuestTicket } from './quest-ticket'

const meta = {
	title: 'Components/QuestTicket',
	component: QuestTicket,
} satisfies Meta<typeof QuestTicket>

export default meta
type Story = StoryObj<typeof meta>

/** The ticket in a lane as wide as one of the Timetable's three. */
function story(kind: QuestKind, width: 'mobile1' | 'mobile2'): Story {
	return {
		globals: { viewport: { value: width } },
		parameters: {
			a11y: {
				config: {
					// The spec names a ticket by its hook alone ("What the small ticket
					// shows"): the stub's number and the print on its back are ornament.
					rules: [{ id: 'label-content-name-mismatch', enabled: false }],
				},
			},
		},
		render: () =>
			defineAureliaStory({
				template: `<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr))">
					<div style="display: flex; padding: 8px"><quest-ticket kind.bind="kind"></quest-ticket></div>
				</div>`,
				props: { kind },
				register: [QuestTicket],
			}),
		play: async ({ canvasElement }) => {
			const ticket = await within(canvasElement).findByRole('button')
			// It shows once its face and drawing are here and it has flown in.
			await waitFor(() => expect(ticket.dataset.state).toBe('rest'))
			await expect(ticket.querySelector('.art svg')).not.toBeNull()
			await expect(ticket).toHaveAccessibleName(/^(Ticket|チケット): /)
			for (const line of ticket.querySelectorAll<HTMLElement>(
				'.s-hook > span',
			)) {
				await expect(line.scrollWidth).toBeLessThanOrEqual(
					line.parentElement?.clientWidth ?? 0,
				)
			}
		},
	}
}

export const Follow = story(QUEST_KINDS[0], 'mobile1')
export const SignUp = story(QUEST_KINDS[1], 'mobile1')
export const Install = story(QUEST_KINDS[2], 'mobile1')
export const Push = story(QUEST_KINDS[3], 'mobile1')
export const Journey = story(QUEST_KINDS[4], 'mobile2')
export const Hype = story(QUEST_KINDS[5], 'mobile2')
export const ShareTierList = story(QUEST_KINDS[6], 'mobile2')
export const ShareLineup = story(QUEST_KINDS[7], 'mobile2')
