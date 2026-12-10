import { expect, type Page, test } from '@playwright/test'

/**
 * A release removes the previous release's hashed files, so a page opened
 * before it asks for files the server no longer has. Only the production build
 * reports that (`vite:preloadError`), so this runs here.
 */

// The screen is imported in the background once the first route is shown, so
// its file is asked for without a click.
const SCREEN_FILE = '**/assets/about-route-*.js'

/** How many times the page document has been asked for. */
function countDocuments(page: Page): () => number {
	let documents = 0
	page.on('request', (request) => {
		if (request.isNavigationRequest()) documents++
	})
	return () => documents
}

test.beforeEach(() => {
	test.skip(
		test.info().project.name !== 'prod-build-phone-light',
		'behaves the same at every size and theme',
	)
})

// @spec components/infrastructure/fan/web/global/page-delivery "A screen's file was replaced by a release"
test('reloads the app when a file of a screen is gone', async ({ page }) => {
	const documents = countDocuments(page)
	// Gone for the page opened before the release, there for the reloaded one.
	await page.route(SCREEN_FILE, (route) =>
		documents() === 1 ? route.fulfill({ status: 404 }) : route.continue(),
	)
	const screenLoaded = page.waitForResponse(
		(response) =>
			response.url().includes('/assets/about-route-') && response.ok(),
	)

	await page.goto('/welcome')

	await screenLoaded
	expect(documents()).toBe(2)
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
})

// @spec components/infrastructure/fan/web/global/page-delivery "The file still cannot be loaded after the reload"
test('reloads only once when the file stays missing', async ({ page }) => {
	const documents = countDocuments(page)
	let refusedAfterReload = 0
	await page.route(SCREEN_FILE, (route) => {
		if (documents() === 2) refusedAfterReload++
		return route.fulfill({ status: 404 })
	})

	await page.goto('/welcome')
	await expect.poll(() => refusedAfterReload).toBeGreaterThan(0)

	// Absence check: no third load follows the second failure.
	await expect(
		page.waitForRequest((request) => request.isNavigationRequest(), {
			timeout: 3000,
		}),
	).rejects.toThrow()
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
})
