import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

/**
 * An app whose own script cannot be loaded cannot report it: the page stayed
 * blank, or on its loading text. `public/start-guard.js` reloads once and then
 * shows the error screen, in each of the four apps. Only a build has the entry
 * scripts these tests refuse.
 */

const RECEPTION = 'http://reception.e2e.test'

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

/** Counts the page documents and refuses `script` for the first `times`. */
async function refuse(page: Page, script: string, times: number) {
	const seen = { documents: 0, refused: 0 }
	page.on('request', (request) => {
		if (request.isNavigationRequest() && request.frame() === page.mainFrame())
			seen.documents++
	})
	await page.route(script, (route) => {
		if (seen.documents > times) return route.fallback()
		seen.refused++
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

// The scanner is a build of its own, which the app server does not serve.
const TYPES: Record<string, string> = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
}
let reception = ''

async function serveReception(page: Page): Promise<void> {
	await page.route(`${RECEPTION}/**`, (route) => {
		const { pathname } = new URL(route.request().url())
		const file = pathname === '/' ? '/reception.html' : pathname
		try {
			return route.fulfill({
				contentType: TYPES[extname(file)],
				body: readFileSync(join(reception, file)),
			})
		} catch {
			return route.fulfill({ status: 404 })
		}
	})
}

test.beforeAll(({}, testInfo) => {
	if (testInfo.project.name !== 'prod-build-phone-light') return
	test.setTimeout(120_000)
	reception = mkdtempSync(join(tmpdir(), 'reception-'))
	execFileSync(
		'node_modules/.bin/vite',
		[
			'build',
			'--config',
			'vite.reception.config.ts',
			'--outDir',
			reception,
			'--emptyOutDir',
		],
		{ stdio: 'pipe' },
	)
})

test.afterAll(() => {
	if (reception) rmSync(reception, { recursive: true, force: true })
})

test.beforeEach(async ({ page }) => {
	test.skip(
		test.info().project.name !== 'prod-build-phone-light',
		'behaves the same at every size and theme',
	)
	await serveReception(page)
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

// The opened screen's file is needed to start too, and the app reports it.
// @spec components/infrastructure/fan/web/global/app-shell "A script needed to start keeps failing"
test("the fan app says so when the opened screen's file keeps failing", async ({
	page,
}) => {
	const seen = await refuse(
		page,
		'**/assets/welcome-route-*.js',
		Number.POSITIVE_INFINITY,
	)

	await page.goto('/welcome')

	await expect.poll(() => seen.documents).toBe(2)
	await expect(heading(page)).toBeVisible()
	await expectNoReload(page)
	expect(seen.documents).toBe(2)
})
