import {
	callsOf,
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
} from '../support/fan-auth'
import { seedSignedInFan } from '../support/fan-shell'
import { stubStripe } from '../support/stripe'
import { expect, type Page, test } from '../support/test'

/**
 * A fan has a verified address before they pay, against a mocked backend,
 * identity provider and payment provider. The code of a sign-up is typed in the
 * hosted login, which has its own tests (cloud-provisioning `zitadel-login/`);
 * the refusals to a fan who never verified are the backend's.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const STORY = 'stories/verify-email-address'
const CODE = '123456'

const user = (emailVerified: boolean) => ({
	id: { value: FAN_SUB },
	email: { value: FAN_EMAIL },
	emailVerified,
	preferredLanguage: 'ja',
	home: { countryCode: 'JP', level1: 'JP-13' },
})

/** The plan the fan is on, LIVE HOUSE, and whether they asked to pay. */
function followPlan() {
	const plan = {
		subscribed: false,
		answers: {
			'FollowPlanService/Get': {},
			'FollowPlanService/Subscribe': () => {
				plan.subscribed = true
				return {
					body: { paymentConfirmationSecret: { value: 'pi_e2e_secret_e2e' } },
				}
			},
		},
	}
	return plan
}

/** Choose HALL on the Plan screen; the card form opens. */
async function chooseHall(page: Page): Promise<void> {
	await page.getByTestId('plan-action-hall').click()
	await expect(page.getByTestId('plan-pay-sheet')).toBeVisible()
	await expect(page.getByTestId('stripe-stub-card')).toBeVisible()
}

test(`@spec ${STORY} "Verified from Settings"`, async ({ page }) => {
	let verified = false
	const plan = followPlan()
	const createTime = new Date().toISOString()
	await seedSignedInFan(
		page,
		{ language: 'ja' },
		{
			'UserService/Get': () => ({ body: { user: user(verified) } }),
			'EmailVerificationService/Get': () => connectError('not_found', 404),
			'EmailVerificationService/Create': {
				emailVerification: { email: { value: FAN_EMAIL }, createTime },
			},
			'EmailVerificationService/Confirm': () => {
				verified = true
				return { body: { user: user(true) } }
			},
			...plan.answers,
		},
	)
	await stubStripe(page)
	await page.goto('/settings')

	await page.getByRole('button', { name: '確認する', exact: true }).click()
	await page.getByTestId('email-verification-code').fill(CODE)

	// The sheet says it is verified, then closes on its own.
	await expect(page.getByTestId('email-verification-verified')).toContainText(
		'メールアドレスを確認しました',
	)
	await expect(page.locator('#email-verification-status')).toHaveText(
		'確認済み',
	)
	await expect(page.getByTestId('email-verification-code')).toBeHidden()
	await page.goto('/settings/plan')
	await chooseHall(page)
	await page.getByTestId('plan-pay-submit').click()
	await expect.poll(() => plan.subscribed).toBe(true)
})

test(`@spec ${STORY} "Sign up and pay"`, async ({ page }) => {
	await page.context().addInitScript(() => {
		if (localStorage.getItem('__e2e_seeded')) return
		localStorage.setItem('__e2e_seeded', '1')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
	})
	let created = false
	const calls = await mockFanRpc(page, {
		'UserService/Get': () =>
			created ? { body: { user: user(true) } } : connectError('not_found', 404),
		// The backend reads the verified address from the sign-up's token.
		'UserService/Create': () => {
			created = true
			return { body: { user: user(true) } }
		},
		...followPlan().answers,
	})
	await mockIdentityProvider(page)
	await stubStripe(page)
	await page.goto('/settings/plan')

	await page.getByTestId('plan-sign-up').click({ timeout: 20_000 })
	await expect(page.getByTestId('plan-action-hall')).toBeVisible({
		timeout: 30_000,
	})

	// The card form opens at once: no code is asked for again.
	await chooseHall(page)
	expect(
		calls.filter((c) => c.method.startsWith('EmailVerificationService/')),
	).toEqual([])
	expect(callsOf(calls, 'UserService/Create')).toHaveLength(1)
	await page.goto('/settings')
	await expect(page.locator('#email-verification-status')).toHaveText(
		'確認済み',
	)
})
