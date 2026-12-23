import { expect, type Page } from '@playwright/test'

import { chooseHomeAtSignUp } from '../support/fan-auth'

/**
 * A throwaway production account a spec signs up with a passkey and deletes
 * again. The page's context must have Playwright's virtual authenticator
 * installed (`context.credentials.install()`). Specs using this keep no trace,
 * screenshot or video: they would record the account's tokens.
 *
 * Its address is on Postmark's black hole domain: Postmark drops the mail sent
 * there and leaves it out of the bounce rate, while mail to a made-up address
 * that cannot receive it counts toward Postmark's 10% bounce-rate limit for
 * the whole account.
 */
export function throwawayEmail(label: string): string {
	return `e2e-${label}-${Date.now()}@blackhole.postmarkapp.com`
}

/** The signed-in fan's identity (`sub`) from the app's stored OIDC session. */
export function signedInFan(page: Page): Promise<string | null> {
	return page.evaluate(() => {
		const key = Object.keys(localStorage).find((k) =>
			k.startsWith('oidc.user:'),
		)
		const value = key ? localStorage.getItem(key) : null
		return value
			? (JSON.parse(value) as { profile: { sub: string } }).profile.sub
			: null
	})
}

/**
 * Sign up from Settings as a guest with a passkey, and wait until the app has
 * the new account signed in. The page's context must have the virtual
 * authenticator installed.
 */
export async function signUp(
	page: Page,
	email: string,
	onSubmit: () => void,
): Promise<void> {
	await page.goto('/settings?lang=ja')
	await page.getByTestId('settings-sign-up').click({ timeout: 30_000 })
	await page.waitForURL(/auth\.liverty-music\.app\/.*register/)

	// The form does not register a value filled before it has hydrated.
	for (const [name, value] of [
		['firstname', 'E2E'],
		['lastname', 'Throwaway'],
		['email', email],
	]) {
		const input = page.locator(`input[name="${name}"]`)
		await expect(async () => {
			await input.fill(value)
			expect(await input.inputValue()).toBe(value)
		}).toPass()
	}
	// @spec components/infrastructure/fan/web/global/hosted-login "Sign-up offers only a passkey"
	await expect(page.getByText('パスワード', { exact: true })).toHaveCount(0)
	await expect(page.locator('input[type="password"]')).toHaveCount(0)
	await page.getByRole('button', { name: '続行' }).click()
	// Continuing creates the account; its passkey is registered next.
	onSubmit()

	await page.waitForURL(/\/ui\/v2\/login\/passkey\/set/)
	await page.getByTestId('submit-button').click()

	// Back in the app once the sign-up callback has run. The guest chose no
	// home area, so the callback asks for one before it creates the account.
	await chooseHomeAtSignUp(page)
	await expect.poll(() => signedInFan(page)).not.toBeNull()
}

/**
 * Delete the signed-in account from Settings: the withdrawal screen, its
 * confirmation dialog, the fresh sign-in with the passkey, then the
 * deleted-account view.
 */
export async function deleteFromSettings(
	page: Page,
	onDeleted: () => void,
): Promise<void> {
	await page.goto('/settings')
	await page.getByTestId('settings-delete-account').click({ timeout: 30_000 })
	await expect(page).toHaveURL(/\/settings\/delete-account$/)

	await expect(page.getByTestId('delete-account-statements')).toBeVisible()
	await expect(page.getByTestId('delete-account-blocker')).toHaveCount(0)
	await page.getByTestId('delete-account-delete').click()
	await expect(page.getByTestId('delete-account-confirm')).toBeVisible()
	await page.getByTestId('delete-account-confirm-delete').click()

	// The fresh sign-in asks for the passkey again, even right after sign-up.
	// The passkey page requests it on load, and the virtual authenticator
	// answers.
	await page.waitForURL(/auth\.liverty-music\.app\/ui\/v2\/login\/passkey/)

	await expect(page.getByTestId('delete-account-deleted')).toBeVisible({
		timeout: 60_000,
	})
	onDeleted()
	await expect(page).toHaveURL(/\/settings\/delete-account$/)
	expect(await signedInFan(page)).toBeNull()
}
