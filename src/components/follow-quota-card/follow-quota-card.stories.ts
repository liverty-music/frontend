import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, within } from 'storybook/test'

import { resolveColor } from '../../../.storybook/contrast'
import { atWidth } from '../../../.storybook/viewport'
import type { FollowPlanTier } from '../../entities/follow-plan'
import { FollowQuotaCard } from './follow-quota-card'

interface Args {
	tier: FollowPlanTier
	remaining: number
	onPlanRequested: () => void
}

const meta = {
	title: 'Components/FollowQuotaCard',
	component: FollowQuotaCard,
	argTypes: {
		tier: {
			control: { type: 'inline-radio' },
			options: ['liveHouse', 'hall', 'arena'],
			description: "The fan's plan.",
		},
		remaining: {
			control: { type: 'number', min: 0 },
			description: 'How many more artists the fan may follow.',
		},
	},
	args: { tier: 'liveHouse', remaining: 2, onPlanRequested: fn() },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<follow-quota-card
			tier.bind="tier"
			remaining.bind="remaining"
			plan-requested.trigger="onPlanRequested()"
		></follow-quota-card>`,
		props: args,
		register: [FollowQuotaCard],
	})

const cardOf = (canvasElement: HTMLElement) =>
	canvasElement.querySelector('.follow-quota-card') as HTMLElement

/**
 * The state's colour is on the ring. The border stays the shared outlined
 * card's in both states (global/ui-primitives "One card style").
 */
async function expectStateColor(card: HTMLElement, role: string) {
	const ring = card.querySelector('.follow-quota-ring') as HTMLElement
	await expect(getComputedStyle(ring, '::after').backgroundColor).toBe(
		resolveColor(card, `var(${role})`),
	)
	await expect(getComputedStyle(card).borderTopColor).toBe(
		resolveColor(card, 'var(--md-sys-color-outline-variant)'),
	)
}

/** Follows remain: a lime ring whose card's button asks for the Plan screen. */
export const FollowsRemaining = {
	render,
	play: async ({ canvasElement, args }) => {
		const card = cardOf(canvasElement)
		await expect(card.textContent).toContain('あと2組フォローできるよ')
		await expect(card.textContent).toContain(
			'無料の LIVE HOUSE プランは30組まで',
		)
		await expect(card).toHaveAttribute('data-full', 'false')
		await expectStateColor(card, '--md-sys-color-tertiary')
		// 28 of 30 in use: the ring's mask stops there.
		const ring = card.querySelector('.follow-quota-ring') as HTMLElement
		await expect(getComputedStyle(ring, '::after').maskImage).toContain('93.33')
		await userEvent.click(within(card).getByRole('button'))
		await expect(args.onPlanRequested).toHaveBeenCalledOnce()
	},
} satisfies Story

/** At the limit: magenta, and a bigger plan is suggested. */
export const AtTheLimit = {
	render,
	args: { remaining: 0 },
	play: async ({ canvasElement }) => {
		const card = cardOf(canvasElement)
		await expect(card.textContent).toContain('フォローできる上限に達しました')
		await expect(card.textContent).toContain('もっとフォローしたいときは')
		await expect(card).toHaveAttribute('data-full', 'true')
		await expectStateColor(card, '--md-sys-color-primary')
	},
} satisfies Story

/** At the largest plan's limit: nothing bigger to suggest. */
export const AtTheArenaLimit = {
	render,
	args: { tier: 'arena', remaining: 0 },
	play: async ({ canvasElement }) => {
		const card = cardOf(canvasElement)
		await expect(card.textContent).toContain('ARENA プランは100組まで')
		await expect(card.textContent).not.toContain('もっとフォローしたいときは')
	},
} satisfies Story

/** The longest copy on a 320 px phone stays inside the card. */
export const NarrowPhone = {
	render,
	args: { remaining: 0 },
	play: async ({ canvasElement }) => {
		await atWidth(320, async () => {
			const card = cardOf(canvasElement)
			await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
		})
	},
} satisfies Story
