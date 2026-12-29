import { expect, type Page, test } from '@playwright/test'

/**
 * The file of a screen can fail to load: a bad connection, or a server that has
 * neither the file nor a way to the asset store. Only the production build
 * splits the screens into such files, so this runs here.
 */

const SCREEN_FILE = '**/assets/consent-route-*.js'

/** How many times the page document has been asked for. */
function countDocuments(page: Page): () => number {
	let documents = 0
	page.on('request', (request) => {
		if (request.isNavigationRequest()) documents++
	})
	return () => documents
}

/** Opens the first screen and waits until the background import was refused. */
async function startOnWelcome(page: Page): Promise<void> {
	const refused = page.waitForResponse(
		(response) =>
			response.url().includes('/assets/consent-route-') && !response.ok(),
	)
	await page.goto('/welcome')
	await refused
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
}

/** Opens a screen inside the running app, as a tap on a link does. */
async function openInApp(page: Page, path: string): Promise<void> {
	await page.evaluate((to) => {
		history.pushState(null, '', to)
		dispatchEvent(new PopStateEvent('popstate'))
	}, path)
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

// @spec components/infrastructure/fan/web/global/page-delivery "The file of the opened screen cannot be loaded"
test('reloads the app when the screen being opened is gone', async ({
	page,
}) => {
	const documents = countDocuments(page)
	// Cannot be loaded by the open page, can be by the reloaded one.
	await page.route(SCREEN_FILE, (route) =>
		documents() === 1 ? route.fulfill({ status: 404 }) : route.continue(),
	)
	await startOnWelcome(page)

	await openInApp(page, '/consent')

	await expect(page.locator('.consent-card').first()).toBeVisible()
	expect(documents()).toBe(2)
})

// @spec components/infrastructure/fan/web/global/page-delivery "The file still cannot be loaded after the reload"
test('does not reload again within a minute and keeps the screen', async ({
	page,
}) => {
	await page.route(SCREEN_FILE, (route) => route.fulfill({ status: 404 }))
	await startOnWelcome(page)
	// The app has just reloaded itself for a missing file.
	await page.evaluate(() =>
		sessionStorage.setItem('preload-reload-time', String(Date.now())),
	)
	const reload = expectNoReload(page)

	await openInApp(page, '/consent')

	await reload
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
})

// @spec components/infrastructure/fan/web/global/page-delivery "A file fetched ahead is missing"
test('does not reload for a screen the fan has not opened', async ({
	page,
}) => {
	await page.route(SCREEN_FILE, (route) => route.fulfill({ status: 404 }))

	await startOnWelcome(page)

	await expectNoReload(page)
})

for (const file of [
	'timetable-route',
	'discovery-route',
	'my-artists-route',
	'tickets-route',
	'not-found-route',
]) {
	// @spec components/infrastructure/fan/web/global/page-delivery "Another screen's file cannot be loaded"
	test(`starts on Welcome without ${file}`, async ({ page }) => {
		let refused = 0
		await page.route(`**/assets/${file}-*.js`, (route) => {
			refused++
			return route.abort()
		})

		await page.goto('/welcome')

		await expect(page.getByTestId('welcome-get-started')).toBeVisible()
		// Fetched ahead in the background, and refused.
		await expect.poll(() => refused).toBeGreaterThan(0)
		await expectNoReload(page)
		await expect(page.getByTestId('welcome-get-started')).toBeVisible()
	})
}

// @spec components/infrastructure/fan/web/global/page-delivery "Another screen's file cannot be loaded"
test('starts on Welcome while the file of Timetable has not arrived', async ({
	page,
}) => {
	let asked = 0
	// Never answered.
	await page.route('**/assets/timetable-route-*.js', () => {
		asked++
	})

	await page.goto('/welcome')

	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
	await expect.poll(() => asked).toBe(1)
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
})

// @spec components/infrastructure/fan/web/global/page-delivery "The opened screen's file cannot be loaded at the start"
test('reloads once when the screen the app is opened on is gone', async ({
	page,
}) => {
	const documents = countDocuments(page)
	await page.route('**/assets/discovery-route-*.js', (route) =>
		documents() === 1 ? route.abort() : route.continue(),
	)

	await page.goto('/discovery')

	await expect(page.locator('discovery-route')).toBeVisible()
	expect(documents()).toBe(2)
})
