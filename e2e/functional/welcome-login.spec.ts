import { OIDC_AUTHORITY } from '../support/auth-mocks'
import { mockFanRpc } from '../support/fan-auth'
import { expect, test } from '../support/test'
import { pressWelcomeLogin } from '../support/welcome-login'
import { welcomePreviewBody } from '../support/welcome-preview'

/**
 * The way to "Log In" that the session capture script takes on production
 * (`scripts/capture-auth-state-password.ts`), with and without the preview that
 * production data decides.
 */

test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 } })

for (const [shape, answer] of [
	['with the guided demo', welcomePreviewBody()],
	['with the hero alone', '{}'],
]) {
	test(`Log In on Welcome starts the sign-in ${shape}`, async ({ page }) => {
		await mockFanRpc(page, {
			'ConcertService/ListByArtists': JSON.parse(answer),
		})
		await page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) =>
			route.fulfill({ contentType: 'text/html', body: '<p>login</p>' }),
		)
		await page.goto('/')

		await pressWelcomeLogin(page)

		await expect(page.getByText('login', { exact: true })).toBeVisible()
	})
}
