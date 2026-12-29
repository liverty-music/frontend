import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

// The screen an app shows when it cannot start, in each of the four apps: it
// says so in Japanese, reloads on request, and is readable in the app's own
// colours. `/config.json` is what fails here.

const SHELL = 'components/infrastructure/fan/web/global/app-shell'

type Answer = 'missing' | 'silent' | { body: string }

/** Answer `/config.json` as told, and count the requests for it. */
async function breakConfig(page: Page, answer: Answer) {
	const seen = { requests: 0 }
	await page.route('**/config.json*', async (route) => {
		seen.requests++
		if (answer === 'silent') return
		if (answer === 'missing') return route.fulfill({ status: 404 })
		return route.fulfill({
			contentType: 'application/json',
			body: answer.body,
		})
	})
	return seen
}

const heading = (page: Page) =>
	page.getByRole('heading', { name: 'アプリを起動できませんでした' })

/** The screen is shown, readable, and its button reloads the page. */
async function expectUsableScreen(
	page: Page,
	seen: { requests: number },
): Promise<void> {
	await expect(heading(page)).toBeVisible({ timeout: 30_000 })
	const { violations, passes } = await new AxeBuilder({ page })
		.withRules(['color-contrast'])
		.analyze()
	expect(violations).toEqual([])
	// The rule did measure the text: it did not pass by finding none.
	expect(passes.flatMap((p) => p.nodes).length).toBeGreaterThan(2)

	const before = seen.requests
	await page.getByRole('button', { name: '再読み込み' }).click()
	await expect.poll(() => seen.requests).toBeGreaterThan(before)
	await expect(heading(page)).toBeVisible({ timeout: 30_000 })
}

test(`@spec ${SHELL} "Network failure on /config.json shows error page" @spec ${SHELL} "Readable on the dark theme"`, async ({
	page,
}) => {
	const seen = await breakConfig(page, 'missing')
	await page.goto('/')
	await expectUsableScreen(page, seen)
	await expect(page.getByText('config.json: HTTP 404')).toBeVisible()
})

test(`@spec ${SHELL} "Schema validation failure shows error page"`, async ({
	page,
}) => {
	await breakConfig(page, {
		body: '{ "environment": "prod", "logLevel": "loud" }',
	})
	await page.goto('/')
	await expect(heading(page)).toBeVisible({ timeout: 30_000 })
	await expect(page.getByText('config.json: field logLevel')).toBeVisible()
})

test(`@spec ${SHELL} "Configuration request times out"`, async ({ page }) => {
	await breakConfig(page, 'silent')
	await page.goto('/')
	await expect(page.getByText('config.json: timeout')).toBeVisible({
		timeout: 30_000,
	})
})

// The time limit of the request (5 s) passes while the app's own files are
// still on their way, as on a first visit on a slow network.
test(`@spec ${SHELL} "The app's files load slowly"`, async ({ page }) => {
	const answered = page.waitForResponse('**/config.json*')
	let held = false
	await page.route('**/*', async (route) => {
		const request = route.request()
		if (
			held ||
			request.resourceType() !== 'script' ||
			// A build names them by their content.
			/\/(config-prefetch|start-guard)(-[0-9a-f]+)?\.js$/.test(request.url())
		)
			return route.fallback()
		// The app's entry script.
		held = true
		await (await answered).finished()
		await new Promise((resolve) => setTimeout(resolve, 5_500))
		return route.fallback()
	})

	await page.goto('/welcome')

	await expect(
		heading(page).or(page.getByTestId('welcome-get-started')),
	).toBeVisible({ timeout: 30_000 })
	expect(held).toBe(true)
	await expect(heading(page)).toHaveCount(0)
})

// @spec components/infrastructure/admin/web/global/app-shell "Configuration cannot be loaded"
test('the admin console says it could not start', async ({ page }) => {
	const seen = await breakConfig(page, 'missing')
	await page.goto('/admin.html')
	await expectUsableScreen(page, seen)
})

// @spec components/infrastructure/organizer/web/global/organizer-shell "Configuration cannot be loaded"
test('the organizer console says it could not start', async ({ page }) => {
	const seen = await breakConfig(page, 'missing')
	await page.goto('/organizer.html')
	await expectUsableScreen(page, seen)
})

// The scanner is a build of its own (`vite.reception.config.ts`), which the
// app server does not serve: build it and serve its files here.
test.describe('the venue scanner', () => {
	const ORIGIN = 'http://reception.e2e.test'
	const TYPES: Record<string, string> = {
		'.html': 'text/html',
		'.js': 'text/javascript',
		'.css': 'text/css',
	}
	let dist = ''

	test.beforeAll(() => {
		test.setTimeout(120_000)
		dist = mkdtempSync(join(tmpdir(), 'reception-'))
		execFileSync(
			'node_modules/.bin/vite',
			[
				'build',
				'--config',
				'vite.reception.config.ts',
				'--outDir',
				dist,
				'--emptyOutDir',
			],
			{ stdio: 'pipe' },
		)
	})

	test.afterAll(() => {
		rmSync(dist, { recursive: true, force: true })
	})

	// @spec components/infrastructure/organizer/web/route/scanner "Configuration cannot be loaded"
	test('says it could not start', async ({ page }) => {
		await page.route(`${ORIGIN}/**`, (route) => {
			const path = new URL(route.request().url()).pathname
			const file = path === '/' ? '/reception.html' : path
			try {
				return route.fulfill({
					contentType: TYPES[extname(file)],
					body: readFileSync(join(dist, file)),
				})
			} catch {
				return route.fulfill({ status: 404 })
			}
		})
		const seen = await breakConfig(page, 'missing')
		await page.goto(`${ORIGIN}/`)
		await expectUsableScreen(page, seen)
	})
})
