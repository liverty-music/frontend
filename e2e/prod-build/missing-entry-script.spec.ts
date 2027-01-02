import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

import {
	buildReception,
	RECEPTION,
	removeReception,
	serveReception,
} from '../support/reception-build'

/**
 * An app whose own script fails cannot say so: the page stayed blank, or on its
 * loading text. The start guard (`shared/start-guard/`) shows the error screen
 * in each of the four apps: after one reload when the entry script cannot be
 * loaded, at once when it throws or the browser cannot parse it. Only a build
 * has the entry scripts these tests break.
 */

const apps = [
	// @spec components/infrastructure/fan/web/global/app-shell "A script needed to start keeps failing"
	{ name: 'the fan app', url: '/welcome', script: '**/assets/index-*.js' },
	// @spec components/infrastructure/admin/web/global/app-shell "A script needed to start keeps failing"
	{
		name: 'the admin console',
		url: '/admin.html',
		script: '**/assets/admin/admin-*.js',
	},
	// @spec components/infrastructure/organizer/web/global/organizer-shell "A script needed to start keeps failing"
	{
		name: 'the organizer console',
		url: '/organizer.html',
		script: '**/assets/organizer/organizer-*.js',
	},
	// @spec components/infrastructure/organizer/web/route/scanner "A script needed to start keeps failing"
	{
		name: 'the venue scanner',
		url: `${RECEPTION}/`,
		script: `${RECEPTION}/assets/reception-*.js`,
	},
]

const heading = (page: Page) =>
	page.getByRole('heading', { name: 'アプリを起動できませんでした' })

/**
 * Refuses `script` in the first `times` page documents, and counts the documents
 * and those it was refused in: WebKit asks twice for a script that answers 404.
 */
async function refuse(page: Page, script: string, times: number) {
	const seen = { documents: 0, refused: 0 }
	const refusedIn = new Set<number>()
	page.on('request', (request) => {
		if (request.isNavigationRequest() && request.frame() === page.mainFrame())
			seen.documents++
	})
	await page.route(script, (route) => {
		if (seen.documents > times) return route.fallback()
		refusedIn.add(seen.documents)
		seen.refused = refusedIn.size
		return route.fulfill({ status: 404 })
	})
	return seen
}

/** Passes when the page is not loaded again within three seconds. */
async function expectNoReload(page: Page): Promise<void> {
	await expect(
		page.waitForRequest((request) => request.isNavigationRequest(), {
			timeout: 3000,
		}),
	).rejects.toThrow()
}

/** One size and theme on each engine. */
const PROJECTS = ['prod-build-phone-light', 'prod-build-webkit']

let reception = ''

test.beforeAll(({}, testInfo) => {
	if (!PROJECTS.includes(testInfo.project.name)) return
	test.setTimeout(120_000)
	reception = buildReception()
})

test.afterAll(() => removeReception(reception))

test.beforeEach(async ({ page }) => {
	test.skip(
		!PROJECTS.includes(test.info().project.name),
		'behaves the same at every size and theme',
	)
	await serveReception(page, reception)
})

// @spec components/infrastructure/fan/web/global/app-shell "A script needed to start fails once"
test('the fan app reloads once and starts', async ({ page }) => {
	const seen = await refuse(page, apps[0].script, 1)

	await page.goto('/welcome')

	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
	await expect(heading(page)).toHaveCount(0)
	expect(seen).toEqual({ documents: 2, refused: 1 })
})

// Each app's scenario is cited in `apps`.
for (const { name, url, script } of apps) {
	test(`${name} reloads once, then says it could not start`, async ({
		page,
	}) => {
		const seen = await refuse(page, script, Number.POSITIVE_INFINITY)

		await page.goto(url)

		await expect(heading(page)).toBeVisible()
		await expectNoReload(page)
		expect(seen.documents).toBe(2)
		const { violations, passes } = await new AxeBuilder({ page })
			.withRules(['color-contrast'])
			.analyze()
		expect(violations).toEqual([])
		// The rule did measure the text: it did not pass by finding none.
		expect(passes.flatMap((p) => p.nodes).length).toBeGreaterThan(2)

		await page.getByRole('button', { name: '再読み込み' }).click()
		await expect.poll(() => seen.documents).toBe(3)
		await expect(heading(page)).toBeVisible()
	})
}

// @spec components/infrastructure/fan/web/global/app-shell "A script needed to start keeps failing"
test('the fan app says so at once while the device is offline', async ({
	page,
}) => {
	await page.addInitScript(() =>
		Object.defineProperty(navigator, 'onLine', { get: () => false }),
	)
	const seen = await refuse(page, apps[0].script, Number.POSITIVE_INFINITY)

	await page.goto('/welcome')

	await expect(heading(page)).toBeVisible()
	await expectNoReload(page)
	expect(seen.documents).toBe(1)
})

// The app itself has started by then, so it tells the failure in the place of
// the screen (OpenSpec `global/error-messages`, "The first screen fails to
// open").
test("the fan app says so in the screen's place when the opened screen's file keeps failing", async ({
	page,
}) => {
	const seen = await refuse(
		page,
		'**/assets/welcome-route-*.js',
		Number.POSITIVE_INFINITY,
	)

	await page.goto('/welcome')

	await expect.poll(() => seen.documents).toBe(2)
	await expect(page.getByTestId('page-error-retry')).toBeVisible()
	await expect(heading(page)).toHaveCount(0)
	await expectNoReload(page)
	expect(seen.documents).toBe(2)
})

// Entry scripts that are loaded and fail: the element fires `load`, not
// `error`, and the page stayed blank (OpenSpec change
// `report-bootstrap-failures`, design D4).
const broken = [
	{
		how: 'throws',
		body: 'throw new TypeError("no such feature")',
		type: 'TypeError',
	},
	{ how: 'cannot be parsed', body: 'const = ;', type: 'SyntaxError' },
]

// @spec components/infrastructure/fan/web/global/app-shell "The entry script throws"
// @spec components/infrastructure/fan/web/global/app-shell "The browser cannot parse the entry script"
// @spec components/infrastructure/admin/web/global/app-shell "The script throws"
// @spec components/infrastructure/organizer/web/global/organizer-shell "The script throws"
// @spec components/infrastructure/organizer/web/route/scanner "The script throws"
for (const { name, url, script } of apps) {
	for (const { how, body, type } of broken) {
		test(`${name} says it could not start when its script ${how}`, async ({
			page,
		}) => {
			const seen = { documents: 0 }
			page.on('request', (request) => {
				if (request.isNavigationRequest()) seen.documents++
			})
			await page.route(script, (route) =>
				route.fulfill({ contentType: 'text/javascript', body }),
			)

			await page.goto(url)

			await expect(heading(page)).toBeVisible()
			await expect(page.getByText(type, { exact: true })).toBeVisible()
			await expect(
				page.getByRole('button', { name: '再読み込み' }),
			).toBeEnabled()
			await expectNoReload(page)
			expect(seen.documents).toBe(1)
		})
	}
}
