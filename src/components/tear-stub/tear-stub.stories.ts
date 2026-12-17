import type { Meta, StoryObj } from '@aurelia/storybook'
import '../../routes/tickets/virtual-ticket/ticket-fonts'
import { TearStub } from './tear-stub'

const meta = {
	title: 'Components/TearStub',
	component: TearStub,
	args: {
		face: {
			artist: 'Mrs. GREEN APPLE',
			title: '',
			venue: '',
			year: 2027,
			month: 2,
			day: 20,
			weekday: '土',
			hue: 140,
			preset: 'default',
			artUrl: '',
		},
	},
} satisfies Meta<typeof TearStub>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
