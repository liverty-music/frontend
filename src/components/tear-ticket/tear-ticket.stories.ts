import type { Meta, StoryObj } from '@aurelia/storybook'

import art from '../../routes/timetable-pick/art/default.jpg'
import '../../routes/tickets/virtual-ticket/ticket-fonts'
import type { TicketPreset } from '../../routes/tickets/virtual-ticket/ticket-presets'
import { TearTicket, type TearTicketFace } from './tear-ticket'

const face = (preset: TicketPreset): TearTicketFace => ({
	artist: 'BUMP OF CHICKEN',
	title: 'BUMP OF CHICKEN TOUR 2027 RATIO CLAVIS',
	venue: 'IGアリーナ',
	year: 2027,
	month: 2,
	day: 20,
	weekday: '土',
	hue: 280,
	preset,
	artUrl: art,
})

const meta = {
	title: 'Components/TearTicket',
	component: TearTicket,
	args: { face: face('default') },
} satisfies Meta<typeof TearTicket>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Rock: Story = { args: { face: face('rock') } }
export const Pop: Story = { args: { face: face('pop') } }
export const Jazz: Story = { args: { face: face('jazz') } }
export const Classic: Story = { args: { face: face('classic') } }
export const Electronic: Story = { args: { face: face('electronic') } }
export const UnderTheTop: Story = { args: { under: true } }
