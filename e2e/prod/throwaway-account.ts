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
 *
 * The hosted login emails a code during the sign-up. The dropped mail is still
 * listed by Postmark's Messages API, so the code is read there, with the
 * server token in `POSTMARK_SERVER_TOKEN`:
 *
 * POSTMARK_SERVER_TOKEN=$(pulumi env get liverty-music/prod \
 *   pulumiConfig.postmark.serverApiToken --value string --show-secrets)
 */
export function throwawayEmail(label: string): string {
	return `e2e-${label}-${Date.now()}@blackhole.postmarkapp.com`
}

/** An email Postmark has sent, as its message search lists it. */
interface SentEmail {
	readonly MessageID: string
	readonly Subject: string
}

/** The sign-up code, 6 capitals and digits, starts the subject in both languages. */
const SIGN_UP_SUBJECT = /^[0-9A-Z]{6}(?![0-9A-Za-z])/

/** The emails Postmark holds for this address. */
async function emailsTo(email: string): Promise<SentEmail[]> {
	const token = process.env.POSTMARK_SERVER_TOKEN
	if (!token) {
		throw new Error(
			'POSTMARK_SERVER_TOKEN is not set: the sign-up code is read from Postmark',
		)
	}
	const query = new URLSearchParams({
		count: '10',
		offset: '0',
		recipient: email,
	})
	// Not Playwright's request context, which would record the token.
	const response = await fetch(
		`https://api.postmarkapp.com/messages/outbound?${query}`,
		{
			headers: {
				Accept: 'application/json',
				'X-Postmark-Server-Token': token,
			},
		},
	)
	if (!response.ok) {
		throw new Error(`Postmark answered ${response.status} to the search`)
	}
	return ((await response.json()) as { Messages: SentEmail[] }).Messages
}

/** The code of the sign-up email to this address that is not among `earlier`. */
async function signUpCode(
	email: string,
	earlier: ReadonlySet<string>,
): Promise<string> {
	let code = ''
	await expect
		.poll(
			async () => {
				// The account exists by now: a failed search is tried again, since
				// giving up would leave it behind.
				const emails = await emailsTo(email).catch((err: unknown) => {
					console.warn(`Could not search Postmark for ${email}: ${err}`)
					return []
				})
				const sent = emails.find(
					(m) => !earlier.has(m.MessageID) && SIGN_UP_SUBJECT.test(m.Subject),
				)
				code = sent?.Subject.match(SIGN_UP_SUBJECT)?.[0] ?? ''
				return code
			},
			{
				message: `the sign-up code emailed to ${email}`,
				timeout: 90_000,
				intervals: [2_000],
			},
		)
		.not.toBe('')
	return code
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

/** The names a passkey is registered under. */
interface PasskeyUser {
	readonly name: string
	readonly displayName: string
}

/**
 * The names of each passkey the page's next documents ask the browser to
 * create. Call it after the virtual authenticator is installed: it wraps the
 * authenticator's `navigator.credentials.create`.
 */
async function recordPasskeyUsers(page: Page): Promise<PasskeyUser[]> {
	const users: PasskeyUser[] = []
	await page.exposeFunction('recordPasskeyUser', (user: PasskeyUser) => {
		users.push(user)
	})
	await page.addInitScript(() => {
		const report = window as unknown as {
			recordPasskeyUser(user: PasskeyUser): Promise<void>
		}
		const create = navigator.credentials.create.bind(navigator.credentials)
		navigator.credentials.create = async (options) => {
			const user = options?.publicKey?.user
			if (user) {
				await report.recordPasskeyUser({
					name: user.name,
					displayName: user.displayName,
				})
			}
			return create(options)
		}
	})
	return users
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
	const passkeyUsers = await recordPasskeyUsers(page)
	await page.goto('/settings?lang=ja')
	await page.getByTestId('settings-sign-up').click({ timeout: 30_000 })
	await page.waitForURL(/auth\.liverty-music\.app\/.*register/)

	// The form does not register a value filled before it has hydrated.
	const emailField = page.getByTestId('email-text-input')
	await expect(async () => {
		await emailField.fill(email)
		expect(await emailField.inputValue()).toBe(email)
	}).toPass()
	// @spec components/infrastructure/fan/web/global/hosted-login "Sign-up offers only a passkey"
	await expect(page.getByText('パスワード', { exact: true })).toHaveCount(0)
	await expect(page.locator('input[type="password"]')).toHaveCount(0)
	// Read before continuing, so a missing token fails before an account exists.
	const earlier = new Set((await emailsTo(email)).map((m) => m.MessageID))
	await page.getByRole('button', { name: '続行' }).click()
	// Continuing creates the account; its code is typed next, then its passkey
	// is registered.
	onSubmit()

	// @spec components/infrastructure/fan/web/global/hosted-login "New fan"
	await page.waitForURL(/\/ui\/v2\/login\/verify/)
	const code = await signUpCode(email, earlier)
	const codeField = page.locator('input[name="code"]')
	await expect(async () => {
		await codeField.fill(code)
		expect(await codeField.inputValue()).toBe(code)
	}).toPass()
	await page.getByTestId('submit-button').click()
	await page.waitForURL(/\/ui\/v2\/login\/authenticator\/set/)
	await page.locator('a[href*="/passkey/set"]').click()
	await page.waitForURL(/\/ui\/v2\/login\/passkey\/set/)
	await page.getByTestId('submit-button').click()
	// @spec components/infrastructure/fan/web/global/hosted-login "Passkey of a new fan"
	await expect
		.poll(() => passkeyUsers)
		.toEqual([{ name: email, displayName: '' }])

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
