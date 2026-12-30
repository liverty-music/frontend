import { expect, type Locator, type Page } from '@playwright/test'

import { FAN_EMAIL, FAN_SUB, type FanRpcAnswer, mockFanRpc } from './fan-auth'

/**
 * Helpers for specs about the fan app's shell chrome (bottom navigation, page
 * header, FAB): a signed-in fan with every prompt and card out of the way,
 * on a mocked backend, and box geometry.
 */

export interface ShellSeed {
	/** Saved FAB handedness (`fab.handed`), set once per browser context. */
	handed?: 'left' | 'right'
	/** UI language saved for the app (`language`). */
	language?: 'ja' | 'en'
	/** Leave the app uninstalled, so the install card is offered. */
	installOffer?: boolean
}

/**
 * Seed a signed-in fan with no card, prompt or area dialog in the way. The
 * fan's own record is answered; `answers` adds the other RPCs a spec needs.
 */
export async function seedSignedInFan(
	page: Page,
	seed: ShellSeed = {},
	answers: Record<string, FanRpcAnswer> = {},
): Promise<void> {
	await page.context().addInitScript(
		({ sub, email, handed, language, installOffer }) => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			if (installOffer) localStorage.removeItem('pwa.installed')
			else localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('guest.home', 'JP-13')
			if (language) localStorage.setItem('language', language)
			if (handed && !sessionStorage.getItem('__handed_seeded')) {
				sessionStorage.setItem('__handed_seeded', '1')
				localStorage.setItem('fab.handed', handed)
			}
			localStorage.setItem(
				'oidc.user:https://auth.dev.liverty-music.app:371355407710421859',
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: 'fake-access-token',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub, email },
					expires_at: 9999999999,
				}),
			)
		},
		{ sub: FAN_SUB, email: FAN_EMAIL, ...seed },
	)
	await mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: FAN_SUB },
				email: { value: FAN_EMAIL },
				emailVerified: true,
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		...answers,
	})
}

export const nav = (page: Page): Locator => page.locator('bottom-nav-bar nav')
export const tabs = (page: Page): Locator => page.locator('.nav-tab')
export const fab = (page: Page): Locator =>
	page.locator('action-menu .action-menu-toggle')
export const fabItems = (page: Page): Locator =>
	page.locator('action-menu .fab-item')

/** Open `path` and wait until the bar shows its four tabs. */
export async function openShell(page: Page, path: string): Promise<void> {
	await page.goto(path)
	await tabs(page).nth(3).waitFor({ timeout: 30_000 })
}

/** Navigate inside the app by tapping the tab of this route (its `data-nav`). */
export async function tapTab(page: Page, route: string): Promise<void> {
	await page.locator(`.nav-tab[data-nav="${route}"]`).click()
}

export interface Box {
	x: number
	y: number
	width: number
	height: number
}

export async function box(locator: Locator): Promise<Box> {
	const b = await locator.boundingBox()
	if (!b) throw new Error('element has no box')
	return b
}

export function intersects(a: Box, b: Box): boolean {
	return (
		a.x < b.x + b.width &&
		b.x < a.x + a.width &&
		a.y < b.y + b.height &&
		b.y < a.y + a.height
	)
}

export const centre = (b: Box) => ({
	x: b.x + b.width / 2,
	y: b.y + b.height / 2,
})

/**
 * Wait until every finite animation and transition under `selector` has
 * finished, so boxes are read at rest. A view transition on the page counts
 * too: it belongs to no element under `selector`, and until it ends the page's
 * root lies over everything, for a tap and for `elementFromPoint`.
 */
export async function settle(page: Page, selector: string): Promise<void> {
	await page.waitForFunction((sel) => {
		if (document.activeViewTransition) return false
		return [...document.querySelectorAll(sel)].every((el) =>
			el
				.getAnimations({ subtree: true })
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.every((a) => a.playState !== 'running'),
		)
	}, selector)
}

/** Publish a snack through the DEV bridge main.ts exposes. */
export async function publishSnack(
	page: Page,
	message: string,
	durationMs: number,
): Promise<void> {
	await page.waitForFunction(
		() =>
			typeof (window as unknown as Record<string, unknown>)
				.__lm_publishSnack === 'function',
	)
	await page.evaluate(
		({ message, durationMs }) => {
			const publish = (window as unknown as Record<string, unknown>)
				.__lm_publishSnack as (m: string, s: string, d: number) => void
			publish(message, 'info', durationMs)
		},
		{ message, durationMs },
	)
}

/**
 * Open the Concerts view filter sheet from the launcher's filter item, and return
 * its area and period rows.
 */
export async function openConcertsFilters(
	page: Page,
): Promise<{ area: Locator; period: Locator }> {
	await fab(page).click()
	await page.locator('action-menu .fab-item[data-action-id="filter"]').click()
	const area = page.getByTestId('nearby-area-row')
	const period = page.getByTestId('nearby-period-row')
	await area.waitFor({ state: 'visible' })
	return { area, period }
}

/** Edit mode of the view on screen, from the action menu's Edit action. */
export async function enterEditMode(page: Page): Promise<void> {
	await fab(page).click()
	await page.locator('action-menu .fab-item[data-action-id="edit"]').click()
	await expect(page.locator('.edit-action-bar')).toBeVisible()
	// The View Transition of the change is over: while it runs the page under
	// the pointer is its snapshot, and nothing can be pressed.
	await expect(page.locator('html.vt-suppress-root')).toHaveCount(0)
}
