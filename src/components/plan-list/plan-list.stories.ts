import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { type AppConfig, IAppConfig } from '../../config/app-config'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import type {
	FollowPlanQuote,
	FollowPlanTier,
} from '../../entities/follow-plan'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IStripeService } from '../../services/stripe-service'
import { IUserStore } from '../../services/user-store'
import { PlanList } from './plan-list'

// The plan list resolves the plan store, so every service it uses is a fake
// registered through `items` and nothing reaches the network.

/** 2027-01-07 00:00 JST. */
const PERIOD_END = new Date('2027-01-06T15:00:00Z')

/** The saved card is declined, and the card form is a placeholder. */
const declinedCard = {
	completeSavedCardPayment: async () => ({
		errorKey: 'payment.error.declined',
	}),
	createPlanElements: async () => ({
		stripe: {},
		elements: {
			create: () => ({
				mount: (host: HTMLElement) => {
					host.textContent = 'Card form (Stripe)'
				},
				destroy: () => {},
			}),
		},
	}),
}

function story(
	previewTier: () => Promise<FollowPlanQuote>,
	{
		tier = 'hall',
		config = { environment: 'dev' },
		emailVerified = true,
	}: {
		tier?: FollowPlanTier
		config?: Partial<AppConfig>
		emailVerified?: boolean
	} = {},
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
			Registration.instance(IFollowPlanStore, {
				previewTier,
				// The saved card does not pay: the fan has to use another one.
				setTier: async () => ({ plan: {}, paymentSecret: 'pi_story' }),
			}),
			Registration.instance(IStripeService, declinedCard),
			Registration.instance(IUserStore, { current: { emailVerified } }),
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

/** A first paid tier chosen with an email that is not verified: no card. */
export const EmailUnverified: Story = {
	render: () =>
		story(quoted(200, 700), { tier: 'liveHouse', emailVerified: false }),
	play: async ({ canvasElement }) => {
		await userEvent.click(within(canvasElement).getByTestId('plan-action-hall'))
		const sheet = await within(document.body).findByTestId('plan-email-sheet')
		await waitFor(() => expect(sheet).toBeVisible())
		await transitionsEnded(sheet.closest<HTMLElement>('dialog') ?? sheet)
		await expect(within(sheet).getByTestId('email-unverified')).toBeVisible()
	},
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

/** The saved card was declined: the same sheet takes another card. */
export const UpgradeWithAnotherCard: Story = {
	render: () => story(quoted(200, 700)),
	play: async ({ canvasElement }) => {
		const sheet = await openUpgrade(canvasElement)
		await waitFor(() =>
			expect(sheet.getByTestId('plan-upgrade-confirm')).toBeEnabled(),
		)
		await userEvent.click(sheet.getByTestId('plan-upgrade-confirm'))
		await waitFor(() =>
			expect(sheet.getByTestId('plan-upgrade-error')).toBeVisible(),
		)
		await expect(sheet.getByTestId('plan-upgrade-card')).toBeVisible()
		await expect(sheet.getByTestId('plan-upgrade-pay')).toBeEnabled()
		await expect(sheet.queryByTestId('plan-upgrade-confirm')).toBeNull()
	},
}
