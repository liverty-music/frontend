import en from '../../src/locales/en/translation.json' with { type: 'json' }
import ja from '../../src/locales/ja/translation.json' with { type: 'json' }
import {
	CONCERT_ID,
	INTERNAL,
	openFailingServer,
} from '../support/failing-server'
import { connectError } from '../support/fan-auth'
import { expect, type Page, test } from '../support/test'
import { mockTicketRpc } from '../support/virtual-ticket-backend'

/**
 * A signed-in fan whose User cannot be loaded or used, in the running app: who
 * is told, where, and what the fan can do about it.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const SPEC = 'components/infrastructure/fan/web/global/error-messages'
const SUPPORT = 'support@liverty-music.app'

const accountError = (page: Page) => page.getByTestId('account-error')
const title = (page: Page) =>
	accountError(page).getByRole('alert').getByRole('heading')

/** A server that has no User for the fan and cannot create one. */
const refused = (code: string, status: number) => ({
	'UserService/Get': () => connectError('not_found', 404),
	'UserService/Create': () => connectError(code, status),
})

test(`@spec ${SPEC} "Timetable and My Artists"`, async ({ page }) => {
	const server = await openFailingServer(page)
	server.fail(INTERNAL, 'UserService/Get')
	for (const address of ['/timetable', '/my-artists']) {
		await page.goto(address)
		await expect(title(page)).toHaveText(ja.failure.service.title, {
			timeout: 30_000,
		})
		// One for the whole content, not one more for the list.
		await expect(page.locator('page-error')).toHaveCount(1)
		await expect(
			page.locator('concert-card, .artist-row, .prompt-card'),
		).toHaveCount(0)
	}
})

test(`@spec ${SPEC} "Trying again"`, async ({ page }) => {
	const server = await openFailingServer(page)
	server.fail(
		INTERNAL,
		'UserService/Get',
		'FollowService/List',
		'ConcertService/ListFollowed',
	)
	await page.goto('/timetable')
	await expect(title(page)).toBeVisible({ timeout: 30_000 })

	server.recover()
	await page.getByTestId('page-error-retry').click()

	await expect(page.locator('timetable-grid concert-card')).toHaveCount(1, {
		timeout: 30_000,
	})
	await expect(page.locator('page-error')).toHaveCount(0)
	await expect(page).toHaveURL(/\/timetable$/)
})

// @spec components/infrastructure/fan/web/global/error-messages "A part of a screen cannot be read"
test(`@spec ${SPEC} "Settings"`, async ({ page }) => {
	const server = await openFailingServer(page)
	server.fail(INTERNAL, 'UserService/Get')
	await page.goto('/settings')

	const settings = page.locator('settings-route')
	const section = (name: string) =>
		settings.locator('section', {
			has: page.getByRole('heading', { name }),
		})
	// Both sections show the User, so its one failure is told once.
	await expect(section('アカウント')).toContainText(ja.failure.service.title, {
		timeout: 30_000,
	})
	await expect(accountError(page)).toHaveCount(1)
	await expect(section('チケットの名義')).toHaveCount(0)
	await expect(settings).not.toContainText('未設定')
	// The rest can be used.
	const sound = settings.getByRole('switch', { name: '効果音' })
	const was = await sound.getAttribute('aria-checked')
	await sound.click()
	await expect(sound).not.toHaveAttribute('aria-checked', was ?? '')
	await expect(
		page
			.getByTestId('settings-sign-out-group')
			.getByRole('button', { name: 'サインアウト' }),
	).toBeEnabled()

	server.recover()
	await page.getByTestId('page-error-retry').click()
	await expect(accountError(page)).toHaveCount(0)
	await expect(section('チケットの名義')).toBeVisible()
})

test(`@spec ${SPEC} "Screens that do not need it"`, async ({ page }) => {
	const server = await openFailingServer(page)
	server.fail(INTERNAL, 'UserService/Get')
	await page.goto('/discovery')
	await expect(
		page.locator('artist-bubbles button').filter({ hasText: 'Vaundy' }),
	).toBeAttached({ timeout: 30_000 })
	await expect(page.locator('page-error')).toHaveCount(0)

	await page.goto(`/concerts/${CONCERT_ID}`)
	await expect(
		page.getByRole('heading', { name: '月と猫のダンス' }),
	).toBeVisible({ timeout: 30_000 })
	await expect(page.locator('page-error')).toHaveCount(0)
})

test(`@spec ${SPEC} "Saved tickets"`, async ({ page }) => {
	const server = await openFailingServer(page)
	await mockTicketRpc(page)
	await page.goto('/tickets')
	const ticket = page.locator('.tickets-event')
	await expect(ticket).toBeVisible({ timeout: 30_000 })

	await page.route('**/liverty_music.rpc.**', (route) => route.abort())
	server.fail('no answer', 'UserService/Get')
	await page.reload()
	await expect(ticket).toBeVisible({ timeout: 30_000 })
	await expect(page.locator('page-error')).toHaveCount(0)
})

for (const [name, answers, cause] of [
	// @spec components/infrastructure/fan/web/global/error-messages "The address belongs to another account"
	[
		'The address belongs to another account',
		refused('already_exists', 409),
		'accountTaken',
	],
	// @spec components/infrastructure/fan/web/global/error-messages "The account was deleted"
	[
		'The account was deleted',
		refused('failed_precondition', 400),
		'accountRemoved',
	],
] as const) {
	test(`@spec ${SPEC} "${name}"`, async ({ page }) => {
		await openFailingServer(page, { answers })
		await page.goto('/my-artists')

		await expect(title(page)).toHaveText(ja.failure[cause].title, {
			timeout: 30_000,
		})
		await expect(accountError(page)).toContainText(
			ja.failure[cause].body.split('\n')[0],
		)
		await expect(page.getByTestId('account-error-sign-out')).toHaveText(
			'サインアウト',
		)
		await expect(page.getByTestId('page-error-retry')).toHaveCount(0)
		// @spec components/infrastructure/fan/web/global/error-messages "Writing to support"
		const mail = accountError(page).getByRole('link', { name: SUPPORT })
		await expect(mail).toBeVisible()
		const address = new URL((await mail.getAttribute('href')) ?? '')
		expect(address.protocol).toBe('mailto:')
		expect(address.pathname).toBe(SUPPORT)
		expect(address.searchParams.get('subject')).toBe('アカウントについて')
	})
}

test(`@spec ${SPEC} "In English"`, async ({ page }) => {
	await openFailingServer(page, {
		language: 'en',
		answers: refused('already_exists', 409),
	})
	await page.goto('/my-artists')
	await expect(title(page)).toHaveText(en.failure.accountTaken.title, {
		timeout: 30_000,
	})
	expect(en.failure.accountTaken.title).toBe(
		'Another account uses this email address',
	)
})
