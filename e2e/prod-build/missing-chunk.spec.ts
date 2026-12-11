import { expect, type Page, test } from '@playwright/test'

/**
 * A release removes the previous release's hashed files, so a page opened
 * before it asks for files the server no longer has. Only the production build
 * splits the screens into such files, so this runs here.
 */

const SCREEN_FILE = '**/assets/about-route-*.js'

/** How many times the page document has been asked for. */
function countDocuments(page: Page): () => number {
	let documents = 0
	page.on('request', (request) => {
		if (request.isNavigationRequest()) documents++
	})
	return () => documents
}

/** Passes when the page is not loaded again within three seconds. */
async function expectNoReload(page: Page): Promise<void> {
	await expect(
		page.waitForRequest((request) => request.isNavigationRequest(), {
			timeout: 3000,
		}),
	).rejects.toThrow()
}

test.beforeEach(() => {
	test.skip(
		test.info().project.name !== 'prod-build-phone-light',
		'behaves the same at every size and theme',
	)
})

// @spec components/infrastructure/fan/web/global/page-delivery "A screen's file was replaced by a release"
test('reloads the app when the screen being opened is gone', async ({
	page,
}) => {
	const documents = countDocuments(page)
	// Gone for the page opened before the release, there for the reloaded one.
	await page.route(SCREEN_FILE, (route) =>
		documents() === 1 ? route.fulfill({ status: 404 }) : route.continue(),
	)

	await page.goto('/about')

	await expect(page.locator('.about-card').first()).toBeVisible()
	expect(documents()).toBe(2)
})

// @spec components/infrastructure/fan/web/global/page-delivery "The file still cannot be loaded after the reload"
test('reloads only once when the file stays missing', async ({ page }) => {
	const documents = countDocuments(page)
	let refusedAfterReload = 0
	await page.route(SCREEN_FILE, (route) => {
		if (documents() === 2) refusedAfterReload++
		return route.fulfill({ status: 404 })
	})

	await page.goto('/about')
	await expect.poll(() => refusedAfterReload).toBeGreaterThan(0)

	await expectNoReload(page)
})

// @spec components/infrastructure/fan/web/global/page-delivery "A file fetched ahead is missing"
test('does not reload for a screen the fan has not opened', async ({
	page,
}) => {
	// The screen is imported in the background once the first route is shown.
	await page.route(SCREEN_FILE, (route) => route.fulfill({ status: 404 }))
	const refused = page.waitForResponse((response) =>
		response.url().includes('/assets/about-route-'),
	)

	await page.goto('/welcome')
	await refused

	await expectNoReload(page)
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
})
