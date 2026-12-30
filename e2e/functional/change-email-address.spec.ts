import {
	callsOf,
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
	seedSignedIn,
} from '../support/fan-auth'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * A signed-in fan moves the account to another address from Settings, against
 * a mocked backend and identity provider: the sheet, the new sign-in it asks
 * for, and the code. What the backend does with the change (the emails to both
 * addresses, the payment provider) is tested there.
 */

const STORY = 'stories/change-email-address'
const SHEET =
	'components/infrastructure/fan/web/global/email-verification-sheet'
const NEW_EMAIL = 'new@example.com'
const CODE = '123456'

/**
 * The fan's account and its EmailVerification, as the backend keeps them. The
 * session is a stored one that does not say when the fan signed in, or with
 * `signIn` one the app gets itself from the identity provider.
 */
async function openSettings(page: Page, { signIn = false } = {}) {
	let email = FAN_EMAIL
	let pending: { email: { value: string }; createTime: string } | undefined
	const user = () => ({
		id: { value: FAN_SUB },
		email: { value: email },
		emailVerified: true,
		home: { countryCode: 'JP', level1: 'JP-13' },
		preferredLanguage: 'ja',
	})

	await mockIdentityProvider(page)
	const calls = await mockFanRpc(page, {
		'UserService/Get': () => ({ body: { user: user() } }),
		'UserService/Create': () => ({ body: { user: user() } }),
		'FollowPlanService/Get': {
			followPlan: { tier: 'FOLLOW_PLAN_TIER_HALL' },
		},
		'EmailVerificationService/Get': () =>
			pending
				? { body: { emailVerification: pending } }
				: connectError('not_found', 404),
		'EmailVerificationService/Create': (body) => {
			const asked = body.email as { value: string } | undefined
			pending = {
				email: asked ?? pending?.email ?? { value: email },
				createTime: new Date().toISOString(),
			}
			return { body: { emailVerification: pending } }
		},
		'EmailVerificationService/Confirm': () => {
			email = pending?.email.value ?? email
			pending = undefined
			return { body: { user: user() } }
		},
	})
	await page.addInitScript(
		({ fan, seed }) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('language', 'ja')
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('ui.notificationPromptDismissed', 'true')
			localStorage.setItem('guest.home', 'JP-13')
			// eslint-disable-next-line no-new-func -- the serialized seeder
			if (seed) new Function(`return (${seed})`)()(fan)
		},
		{
			fan: { sub: FAN_SUB, email: FAN_EMAIL },
			seed: signIn ? null : seedSignedIn.toString(),
		},
	)
	if (signIn) {
		await page.goto('/settings/plan')
		await page.getByTestId('plan-sign-up').click({ timeout: 20_000 })
		await expect(page.getByTestId('plan-usage')).toBeVisible({
			timeout: 30_000,
		})
	}
	await page.goto('/settings')
	await expect(page.locator('#account-email')).toHaveText(FAN_EMAIL, {
		timeout: 20_000,
	})
	return { calls }
}

const sheet = (page: Page) => page.getByTestId('email-verification-sheet')
const code = (page: Page) => page.getByTestId('email-verification-code')
const badge = (page: Page) => page.locator('#email-verification-status')

/**
 * 変更, the new address, the new sign-in it asks for, and the send: ends on
 * the code step for the new address.
 */
async function askForChange(page: Page): Promise<void> {
	await page.getByRole('button', { name: '変更' }).click()
	await page.getByTestId('email-verification-address').fill(NEW_EMAIL)
	await page.getByTestId('email-verification-send').click()

	// Back from the hosted login: the same screen, the address ready to send.
	await expect(page.getByTestId('email-verification-address')).toHaveValue(
		NEW_EMAIL,
		{ timeout: 20_000 },
	)
	await expect(page).toHaveURL(/\/settings$/)
	await page.getByTestId('email-verification-send').click()
	await expect(sheet(page)).toHaveAttribute('data-view', 'code')
	await expect(page.getByTestId('email-verification-sent-to')).toContainText(
		NEW_EMAIL,
	)
}

test(`@spec ${STORY} "Changed"`, async ({ page }) => {
	const { calls } = await openSettings(page)

	await askForChange(page)
	await code(page).fill(CODE)

	await expect(page.locator('#account-email')).toHaveText(NEW_EMAIL)
	await expect(badge(page)).toHaveText('確認済み')
	await expect(page.getByTestId('email-verification-code')).toBeHidden()
	// Still signed in.
	await expect(page.getByTestId('settings-sign-out-group')).toBeVisible()
	const [create] = callsOf(calls, 'EmailVerificationService/Create')
	expect(create.body.email).toEqual({ value: NEW_EMAIL })
	expect(create.body.idToken).toBeTruthy()
})

test(`@spec ${SHEET} "Just signed in"`, async ({ page }) => {
	// What the app keeps of its token's claims is what decides here.
	const { calls } = await openSettings(page, { signIn: true })

	await page.getByRole('button', { name: '変更' }).click()
	await page.getByTestId('email-verification-address').fill(NEW_EMAIL)
	await page.getByTestId('email-verification-send').click()

	await expect(sheet(page)).toHaveAttribute('data-view', 'code')
	const [create] = callsOf(calls, 'EmailVerificationService/Create')
	expect(create.body.email).toEqual({ value: NEW_EMAIL })
})

test(`@spec ${STORY} "Never confirmed"`, async ({ page }) => {
	const { calls } = await openSettings(page)

	await askForChange(page)
	await page.keyboard.press('Escape')
	await expect(code(page)).toBeHidden()
	await page.reload()

	await expect(page.locator('#account-email')).toHaveText(FAN_EMAIL)
	await expect(badge(page)).toHaveText('確認済み')
	expect(callsOf(calls, 'EmailVerificationService/Confirm')).toHaveLength(0)
})

test(`@spec ${STORY} "Address with an account"`, async ({ page }) => {
	await openSettings(page)

	// The backend answers as it does for a free address.
	await askForChange(page)

	await expect(page.getByTestId('email-verification-send-error')).toBeHidden()
	await expect(page.getByTestId('email-verification-code-error')).toBeHidden()
	await expect(page.locator('#account-email')).toHaveText(FAN_EMAIL)
})
