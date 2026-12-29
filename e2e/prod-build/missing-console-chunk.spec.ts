import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Page } from '@playwright/test'

import { installAdmin } from '../support/admin'
import {
	connectError,
	type ConsoleOptions,
	installConsole,
	ORG,
	SERIES,
} from '../support/organizer'
import { seriesList, XX_TOUR } from '../support/organizer-data'
import {
	buildReception,
	RECEPTION,
	removeReception,
	serveReception,
} from '../support/reception-build'
import { expect, test } from '../support/test'

/**
 * The consoles and the venue scanner show every screen with the script they
 * start with, so a screen has no file of its own that a release can remove or a
 * bad connection can fail to bring. Only a build shows which files there are.
 */

const ORIGIN = 'http://localhost:9100'

const startupError = (page: Page) =>
	page.getByRole('heading', { name: 'アプリを起動できませんでした' })

/**
 * The scripts a page's HTML names: the module script it starts with and the
 * classic start guard before it.
 */
function namedScripts(html: string): string[] {
	if (!/<script type="module"[^>]*\ssrc="/.test(html))
		throw new Error('the page names no module script')
	return [...html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(
		(match) => match[1],
	)
}

/**
 * Refuses every built script but those the page names, as a server that has lost
 * them would. Refusing none is the passing case: no other script is asked for.
 */
async function serveNamedScriptsOnly(page: Page, named: string[]) {
	const seen = { documents: 0, refused: [] as string[] }
	page.on('request', (request) => {
		if (request.isNavigationRequest() && request.frame() === page.mainFrame())
			seen.documents++
	})
	await page.route('**/assets/**/*.js', (route) => {
		const { pathname } = new URL(route.request().url())
		if (named.includes(pathname)) return route.fallback()
		seen.refused.push(pathname)
		return route.fulfill({ status: 404 })
	})
	return seen
}

/**
 * Refuses every built script from now on, as after a release, and counts the
 * page documents asked for from now on: a reload is one.
 */
async function removeScripts(page: Page) {
	const seen = { documents: 0 }
	page.on('request', (request) => {
		if (request.isNavigationRequest() && request.frame() === page.mainFrame())
			seen.documents++
	})
	await page.route('**/assets/**/*.js', (route) =>
		route.fulfill({ status: 404 }),
	)
	return seen
}

async function expectStarted(
	page: Page,
	seen: { documents: number; refused: string[] },
): Promise<void> {
	await expect(startupError(page)).toHaveCount(0)
	expect(seen).toEqual({ documents: 1, refused: [] })
}

/** The scripts the page served at `path` names. */
async function builtScripts(page: Page, path: string): Promise<string[]> {
	return namedScripts(await (await page.request.get(path)).text())
}

/**
 * Drops the seeded session, so that the OIDC callback stays on its screen and
 * says that sign-in failed instead of moving on.
 */
async function dropSession(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.clear())
}

/** The state a screen needs in order to be shown and to stay. */
type ScreenState = ConsoleOptions & { signedOut?: boolean }

async function organizerConsole(
	page: Page,
	{ signedOut, rpc, ...options }: ScreenState = {},
): Promise<void> {
	await installConsole(page, {
		origin: ORIGIN,
		language: 'ja',
		...options,
		rpc: { 'SeriesService/List': seriesList([XX_TOUR]), ...rpc },
	})
	if (signedOut) await dropSession(page)
}

let reception = ''

test.beforeAll(({}, testInfo) => {
	if (testInfo.project.name !== 'prod-build-phone-light') return
	test.setTimeout(120_000)
	reception = buildReception()
})

test.afterAll(() => removeReception(reception))

test.beforeEach(() => {
	test.skip(
		test.info().project.name !== 'prod-build-phone-light',
		'behaves the same at every size and theme',
	)
})

test.describe('admin console', () => {
	for (const [path, screen, signedOut] of [
		['/welcome', 'welcome-route'],
		['/approval-queue', 'approval-queue-route'],
		['/approved-concerts', 'approved-concerts-route'],
		['/organizers', 'organizers-route'],
		['/users', 'users-route'],
		['/artist-mbids', 'artist-mbids-route'],
		['/artists/a-1/concerts', 'artist-concerts-route'],
		['/auth/callback', 'auth-callback-route', true],
	] as const) {
		// @spec components/infrastructure/admin/web/global/app-shell "No other script can be loaded"
		test(`shows ${path} from its start-up script alone`, async ({ page }) => {
			await installAdmin(page, {}, ORIGIN)
			if (signedOut) await dropSession(page)
			const seen = await serveNamedScriptsOnly(
				page,
				await builtScripts(page, '/admin.html'),
			)

			await page.goto(path)

			await expect(page.locator(screen)).toBeVisible()
			await expectStarted(page, seen)
		})
	}

	// @spec components/infrastructure/admin/web/global/app-shell "A release replaces the files while the console is open"
	test('opens another screen after a release', async ({ page }) => {
		await installAdmin(page, {}, ORIGIN)
		await page.goto('/welcome')
		await expect(page.locator('.admin-welcome-card')).toBeVisible()
		const seen = await removeScripts(page)

		await page.getByRole('link', { name: 'Delete a fan account' }).click()

		await expect(page.locator('users-route')).toBeVisible()
		expect(seen.documents).toBe(0)
	})
})

test.describe('organizer console', () => {
	const event = `${SERIES}/s-tour/events/e-1103`
	const screens: [path: string, screen: string, state?: ScreenState][] = [
		[ORG, 'home-route'],
		[`${ORG}/settings`, 'settings-route'],
		[SERIES, 'concerts-route'],
		[`${SERIES}/new`, 'concert-editor-route'],
		[`${SERIES}/s-tour`, 'concert-route'],
		[`${event}/ticket-sales`, 'sales-tab'],
		[`${event}/scanners`, 'reception-tab'],
		[`${event}/ticket-sales/new?method=lottery`, 'sale-editor-route'],
		['/find-organizer', 'find-organizer-route'],
		[
			// The landing stays when the caller's Organizer cannot be read.
			'/',
			'landing-route',
			{
				rpc: {
					'OrganizerService/Get': () => connectError('internal', 'e2e', 500),
				},
			},
		],
		['/denied', 'denied-route', { owner: false }],
		['/other-organizer', 'denied-route'],
		['/auth/callback', 'auth-callback-route', { signedOut: true }],
	]
	for (const [path, screen, state] of screens) {
		// @spec components/infrastructure/organizer/web/global/organizer-shell "No other script can be loaded"
		test(`shows ${path} from its start-up script alone`, async ({ page }) => {
			await organizerConsole(page, state)
			const seen = await serveNamedScriptsOnly(
				page,
				await builtScripts(page, '/organizer.html'),
			)

			await page.goto(path)

			await expect(page.locator(screen)).toBeVisible()
			await expectStarted(page, seen)
		})
	}

	// @spec components/infrastructure/organizer/web/global/organizer-shell "A release replaces the files while the console is open"
	test('opens another screen after a release', async ({ page }) => {
		await organizerConsole(page)
		await page.goto(ORG)
		await expect(page.locator('home-route')).toBeVisible()
		const seen = await removeScripts(page)

		await page.getByRole('link', { name: '設定' }).click()

		await expect(page.locator('settings-route')).toBeVisible()
		expect(seen.documents).toBe(0)
	})
})

test.describe('venue scanner', () => {
	// @spec components/infrastructure/organizer/web/route/scanner "No other script can be loaded"
	test('shows its screen from its start-up script alone', async ({ page }) => {
		await serveReception(page, reception)
		const named = namedScripts(
			readFileSync(join(reception, 'reception.html'), 'utf8'),
		)
		const seen = await serveNamedScriptsOnly(page, named)

		await page.goto(`${RECEPTION}/`)

		await expect(page.locator('scanner-route')).toBeVisible()
		await expectStarted(page, seen)
	})
})
