import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor, within } from 'storybook/test'

import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { typefaceOf } from '../../../.storybook/typeface'
import { QUEST_KINDS, type QuestKind } from '../../entities/quest'
import { expectNoAutospace, linesPastTheEdge } from './hook-room.fixture'
import { QuestTicket } from './quest-ticket'

const meta = {
	title: 'Components/QuestTicket',
	component: QuestTicket,
	parameters: {
		a11y: {
			config: {
				// The spec names a ticket by its hook alone ("What the small ticket
				// shows"): the stub's number and the print on its back are ornament.
				rules: [{ id: 'label-content-name-mismatch', enabled: false }],
			},
		},
	},
} satisfies Meta<typeof QuestTicket>

export default meta
type Story = StoryObj<typeof meta>

/** Every line of the hook is inside the ticket. */
async function expectLinesInside(ticket: HTMLElement): Promise<void> {
	const hook = ticket.querySelector<HTMLElement>('.s-hook')
	if (!hook) throw new Error('no hook')
	await expect(hook.children.length).toBeGreaterThan(0)
	await expect(linesPastTheEdge(hook, hook)).toEqual([])
}

/** The ticket in a lane as wide as one of the Timetable's three. */
function story(kind: QuestKind, width: 'mobile1' | 'mobile2'): Story {
	return {
		globals: { viewport: { value: width } },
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
			// It shows once its typefaces and drawing are here and it has flown in.
			await waitFor(() => expect(ticket.dataset.state).toBe('rest'))
			await expect(ticket.querySelector('.art svg')).not.toBeNull()
			await expect(ticket).toHaveAccessibleName(/^(Ticket|チケット): /)
			// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
			await expect(typefaceOf(ticket.querySelector('.s-hook > span'))).toBe(
				'851 Makapop',
			)
			await expectLinesInside(ticket)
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

const allTickets: Story['render'] = () =>
	defineAureliaStory({
		template: `<div style="display: grid; grid-template-columns: repeat(3, minmax(0, 1fr))">
			<div repeat.for="kind of kinds" style="display: flex; padding: 8px"><quest-ticket kind.bind="kind"></quest-ticket></div>
		</div>`,
		props: { kinds: QUEST_KINDS },
		register: [QuestTicket],
	})

/** The eight tickets, once each has flown in. */
async function ticketsAtRest(root: HTMLElement): Promise<HTMLElement[]> {
	return waitFor(() => {
		const tickets = [
			...root.querySelectorAll<HTMLElement>('[data-testid="quest-ticket"]'),
		]
		if (tickets.length !== QUEST_KINDS.length) throw new Error('no tickets yet')
		for (const ticket of tickets) expect(ticket.dataset.state).toBe('rest')
		return tickets
	})
}

/** Every ticket at the phone widths in both languages: each line fits. */
export const FitEveryPhoneWidthAndLanguage = {
	render: allTickets,
	play: async ({ canvasElement }) => {
		const tickets = await ticketsAtRest(canvasElement)
		const host = tickets[0].closest<HTMLElement>('quest-ticket')
		if (!host) throw new Error('no host')
		// @spec components/infrastructure/fan/web/global/design-tokens "Hook of a quest ticket with Latin letters or digits"
		for (const ticket of tickets) expectNoAutospace(ticket, '.s-hook > span')
		await atEveryPhoneWidthAndLanguage(host, async () => {
			for (const ticket of tickets) await expectLinesInside(ticket)
		})
	},
} satisfies Story

/**
 * The brand typeface cannot be had: the hooks are in Noto Sans JP, whose kana
 * are wider, and each line still fits.
 */
export const WithoutTheBrandTypeface = {
	render: allTickets,
	beforeEach: () => {
		const faces = [...document.fonts].filter((face) =>
			face.family.includes('851 Makapop'),
		)
		for (const face of faces) document.fonts.delete(face)
		return () => {
			for (const face of faces) document.fonts.add(face)
		}
	},
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/design-tokens "Quest ticket without the brand typeface"
		const tickets = await ticketsAtRest(canvasElement)
		// Without its font files a family draws nothing, so the next one does.
		await expect(
			[...document.fonts].some((face) => face.family.includes('851 Makapop')),
		).toBe(false)
		const host = tickets[0].closest<HTMLElement>('quest-ticket')
		if (!host) throw new Error('no host')
		await atEveryPhoneWidthAndLanguage(host, async () => {
			for (const ticket of tickets) await expectLinesInside(ticket)
		})
	},
} satisfies Story
