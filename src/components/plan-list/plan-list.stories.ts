import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { IDocumentLocation } from '../../adapter/browser/document-location'
import { type AppConfig, IAppConfig } from '../../config/app-config'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import type {
	FollowPlanQuote,
	FollowPlanTier,
} from '../../entities/follow-plan'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IStripeService } from '../../services/stripe-service'
import { PlanList } from './plan-list'

// The plan list resolves the plan store, so every service it uses is a fake
// registered through `items` and nothing reaches the network.

/** 2027-01-07 00:00 JST. */
const PERIOD_END = new Date('2027-01-06T15:00:00Z')

function story(
	previewTier: () => Promise<FollowPlanQuote>,
	{
		tier = 'hall',
		config = { environment: 'dev' },
	}: { tier?: FollowPlanTier; config?: Partial<AppConfig> } = {},
) {
	return defineAureliaStory({
		template: '<plan-list plan.bind="plan"></plan-list>',
		props: {
			plan: {
				tier,
				status: 'active',
				keptArtistIds: [],
				billingPageAvailable: tier !== 'liveHouse',
				periodEndTime: PERIOD_END,
			},
		},
		register: [PlanList, BusyOnClickCustomAttribute],
		items: [
			Registration.instance(IAppConfig, config),
			Registration.instance(IFollowPlanStore, { previewTier }),
			Registration.instance(IStripeService, {}),
			Registration.instance(IDocumentLocation, { assign: () => {} }),
			Registration.instance(IRouter, { load: async () => true }),
			Registration.instance(IAnalyticsService, { capture: () => {} }),
		],
	})
}

const quoted = (chargeAmountYen: number, nextChargeAmountYen: number) => () =>
	Promise.resolve({
		chargeAmountYen,
		nextChargeAmountYen,
		nextChargeTime: PERIOD_END,
		quoteTime: new Date('2026-12-22T03:00:00Z'),
	})

/** Tap ARENA's button and wait for the sheet to arrive. */
async function openUpgrade(canvasElement: HTMLElement) {
	await userEvent.click(within(canvasElement).getByTestId('plan-action-arena'))
	const sheet = await within(document.body).findByTestId('plan-upgrade-sheet')
	const dialog = sheet.closest<HTMLElement>('dialog') ?? sheet
	await waitFor(() => expect(sheet).toBeVisible())
	await transitionsEnded(dialog)
	return within(sheet)
}

const meta = {
	title: 'Components/PlanList',
	component: PlanList,
	// A phone: the sheet holds the longest text of the plan flow.
	globals: { viewport: { value: 'mobile1' } },
} satisfies Meta<typeof PlanList>

export default meta
type Story = StoryObj<typeof meta>

/** A HALL fan's cards. */
export const HallFan: Story = {
	render: () => story(quoted(200, 700)),
}

/** Production before the switch to live payments: no paid plan to choose. */
export const PaidPlansNotOnSale: Story = {
	render: () =>
		story(quoted(200, 700), {
			tier: 'liveHouse',
			config: { environment: 'prod', stripePublishableKey: 'pk_test_story' },
		}),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await waitFor(() =>
			expect(canvas.getByTestId('plan-list-preparing')).toBeVisible(),
		)
		await expect(canvas.queryByTestId('plan-action-hall')).toBeNull()
		await expect(canvas.queryByTestId('plan-action-arena')).toBeNull()
	},
}

/** The upgrade confirmation with what is charged today and next. */
export const UpgradeConfirmation: Story = {
	render: () => story(quoted(200, 700)),
	play: async ({ canvasElement }) => {
		const sheet = await openUpgrade(canvasElement)
		await waitFor(() =>
			expect(sheet.getByTestId('plan-upgrade-today')).toHaveTextContent('200'),
		)
		await expect(sheet.getByTestId('plan-upgrade-next')).toHaveTextContent(
			'700',
		)
		await expect(sheet.getByTestId('plan-upgrade-confirm')).toBeEnabled()
	},
}

/** Near the renewal the difference moves to the next payment. */
export const UpgradeAddedToNextPayment: Story = {
	render: () => story(quoted(0, 713)),
	play: async ({ canvasElement }) => {
		const sheet = await openUpgrade(canvasElement)
		await waitFor(() =>
			expect(sheet.getByTestId('plan-upgrade-next')).toHaveTextContent('713'),
		)
	},
}

/** The amounts cannot be read: nothing can be confirmed. */
export const UpgradeAmountsUnavailable: Story = {
	render: () => story(() => Promise.reject(new Error('unavailable'))),
	play: async ({ canvasElement }) => {
		const sheet = await openUpgrade(canvasElement)
		await waitFor(() =>
			expect(sheet.getByTestId('plan-quote-failed')).toBeVisible(),
		)
		await expect(sheet.getByTestId('plan-upgrade-confirm')).toBeDisabled()
	},
}
