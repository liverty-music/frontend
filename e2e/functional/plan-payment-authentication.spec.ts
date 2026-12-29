import { openShell, seedSignedInFan } from '../support/fan-shell'
import { stubStripe } from '../support/stripe'
import { expect, test } from '../support/test'

/**
 * The bank asks for a code while the payment sheet is open. The sheet is in the
 * top layer, so a window that stays out of it opens behind the sheet and the
 * fan cannot enter the code.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

test(`@spec components/infrastructure/fan/web/global/plan-list "The bank asks for a code"`, async ({
	page,
}) => {
	let paid = false
	await seedSignedInFan(
		page,
		{ language: 'ja' },
		{
			'FollowPlanService/Subscribe': {
				paymentConfirmationSecret: { value: 'pi_e2e_secret_e2e' },
			},
			'FollowPlanService/Get': async () => ({
				body: paid ? { followPlan: { tier: 'FOLLOW_PLAN_TIER_HALL' } } : {},
			}),
		},
	)
	await stubStripe(page, { authenticate: true })
	await openShell(page, '/settings/plan')
	await page.getByTestId('plan-action-hall').click()
	await page.getByTestId('plan-pay-submit').click()

	const submitCode = page.getByRole('button', { name: 'Submit code (stub)' })
	await expect(submitCode).toBeVisible()
	paid = true
	// A click lands only when nothing lies over the button.
	await submitCode.click({ timeout: 5_000 })

	await expect(page.getByTestId('plan-pay-sheet')).toBeHidden()
	await expect(page.getByTestId('plan-tier-hall')).toHaveAttribute(
		'data-current',
		'true',
	)
})

test(`@spec components/infrastructure/fan/web/global/plan-list "The bank asks for a code on an upgrade"`, async ({
	page,
}) => {
	let paid = false
	const periodEndTime = '2099-01-07T00:00:00Z'
	await seedSignedInFan(
		page,
		{ language: 'ja' },
		{
			'FollowPlanService/Get': async () => ({
				body: {
					followPlan: {
						tier: paid ? 'FOLLOW_PLAN_TIER_ARENA' : 'FOLLOW_PLAN_TIER_HALL',
						periodEndTime,
					},
				},
			}),
			'FollowPlanService/PreviewTier': {
				quote: {
					chargeAmount: '200',
					nextChargeAmount: '700',
					nextChargeTime: periodEndTime,
					quoteTime: '2098-12-22T03:04:05Z',
				},
			},
			// The saved card did not pay yet: still HALL, with the payment secret.
			'FollowPlanService/SetTier': {
				followPlan: { tier: 'FOLLOW_PLAN_TIER_HALL', periodEndTime },
				paymentConfirmationSecret: { value: 'pi_e2e_secret_e2e' },
			},
		},
	)
	await stubStripe(page, { authenticate: true })
	await openShell(page, '/settings/plan')
	await page.getByTestId('plan-action-arena').click()
	await page.getByTestId('plan-upgrade-confirm').click()

	const submitCode = page.getByRole('button', { name: 'Submit code (stub)' })
	await expect(submitCode).toBeVisible()
	paid = true
	await submitCode.click({ timeout: 5_000 })

	await expect(page.getByTestId('plan-upgrade-sheet')).toBeHidden()
	await expect(page.getByTestId('plan-tier-arena')).toHaveAttribute(
		'data-current',
		'true',
	)
})
