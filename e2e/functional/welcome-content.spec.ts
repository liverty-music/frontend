import { expect, type Page, test } from '../support/test'

/**
 * What Welcome says, read off the rendered page: its hero and its actions, with
 * one line more for a friend who came from a shared tier list. The backend answers
 * nothing, so the page shows its buttons without the demo.
 */

test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const TIER_NOTE = 'あなただけの遠征 Tier 表を作ろう！'

/** Everything Welcome shows, in reading order, without whitespace. */
async function textAt(page: Page, address: string): Promise<string> {
	await page.goto(address)
	await expect(page.getByTestId('welcome-get-started')).toBeVisible({
		timeout: 30_000,
	})
	return (await page.locator('welcome-route').innerText()).replace(/\s/g, '')
}

const joined = (...parts: string[]) => parts.join('').replace(/\s/g, '')

// The same three reads show no line about whether an account is needed beside
// the actions: the expected text holds only the hero, the tier note and the actions.
test('@spec components/infrastructure/fan/web/route/welcome "Only existing capabilities are advertised" @spec components/infrastructure/fan/web/route/welcome "Guest-friendly copy shown alongside preview"', async ({
	page,
}) => {
	await page.addInitScript(() => localStorage.setItem('language', 'ja'))
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	const hero = [
		'LIVERTY MUSIC',
		'大好きなあのバンドのライブ、絶対に見逃さない。',
		'公式サイト、SNS、チケットサイトのパトロールはもう終わり。',
		'Liverty Music が追う。あなたは行くだけ。',
		// The language choice, with its name for a screen reader.
		'Language日本語EN',
	]
	const actions = [
		'アーティストをフォローする',
		'ログイン',
		'ログインできない場合',
	]

	// Nothing else: no statistics, social proof or marquee of names.
	expect(await textAt(page, '/welcome')).toBe(joined(...hero, ...actions))
	expect(
		await textAt(page, '/welcome?utm_source=share&utm_campaign=timetable'),
	).toBe(joined(...hero, ...actions))
	expect(
		await textAt(page, '/welcome?utm_source=share&utm_campaign=tier'),
	).toBe(joined(...hero, TIER_NOTE, ...actions))
})
