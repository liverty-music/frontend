import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import {
	PageHelp,
	type PageHelpPage,
} from '../../src/components/page-help/page-help'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { IAuthService } from '../../src/services/auth-service'
import { IGuideService } from '../../src/services/guide-service'
import { IOnboardingService } from '../../src/services/onboarding-service'

/** Pass-through sheet (jsdom has no Popover API); always shows its content. */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'ariaLabel'],
	},
	class {},
)
const SvgIconStub = CustomElement.define(
	{ name: 'svg-icon', template: '', bindables: ['name'] },
	class {},
)

interface Options {
	signedIn?: boolean
	view?: 'artists' | 'concerts'
	tierReplayable?: boolean
}

async function render(
	page: PageHelpPage,
	lng: 'ja' | 'en' = 'ja',
	opts: Options = {},
) {
	const guide = { replay: vi.fn() }
	const fixture = await createFixture
		.html(
			`<page-help page="${page}" view="${opts.view ?? 'artists'}" tier-replayable.bind="${opts.tierReplayable ?? true}"></page-help>`,
		)
		.deps(
			Registration.instance(IAuthService, {
				isAuthenticated: opts.signedIn ?? true,
			}),
			Registration.instance(IGuideService, guide),
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng,
					resources: { ja: { translation: ja }, en: { translation: en } },
				}
			}),
			Registration.instance(IOnboardingService, { isOnboarding: false }),
			BottomSheetStub,
			SvgIconStub,
			PageHelp,
		)
		.build().started
	await tasksSettled()
	const host = fixture.appHost
	const titles = [...host.querySelectorAll('.help-section-title')].map(
		(h) => h.textContent,
	)
	const replays = [...host.querySelectorAll('.page-help-replay')].map(
		(b) => (b as HTMLElement).dataset.testid,
	)
	return { host, titles, text: host.textContent ?? '', replays, guide }
}

describe('page help content', () => {
	it('@spec components/infrastructure/fan/web/global/page-help "Discovery help content"', async () => {
		const { host, titles, text } = await render('discovery')
		const t = ja.pageHelp.discovery

		expect(titles).toEqual([
			t.findingSectionTitle,
			t.concertsSectionTitle,
			t.unfollowSectionTitle,
			ja.pageHelp.support.title,
		])
		expect(t.concertsSectionTitle).toBe('ライブ')
		expect(ja.pageHelp.support.title).toBe('困ったときは')
		// The follow limit as it applies to a signed-in fan.
		const limit = host.querySelector('[data-testid="help-follow-limit"]')
		expect(limit?.textContent).toBe(t.limitSignedIn)
		expect(limit?.textContent).toContain('無料の LIVE HOUSE プランは30組まで')
		expect(limit?.textContent).toContain('設定の「プラン」')
		expect(text).toContain(t.concertsDesc)
		expect(text).toContain(t.description)
		// One tip, the search bar; no genre tip and no chip picture, since
		// Discovery has no genre filter.
		expect(host.querySelector('.page-help-chip-demo')).toBeNull()
		expect(
			[...host.querySelectorAll('.page-help-tips li')].map(
				(li) => li.textContent,
			),
		).toEqual([t.searchTip])
		expect(text).not.toContain('ジャンル')
		expect(text).toContain(t.unfollowDesc)
		// On the bubbles each section with a moment ends with 「チュートリアル」.
		const { replays } = await render('discovery')
		expect(replays).toEqual(['help-replay-finding', 'help-replay-concerts'])
		expect(
			host.querySelector('[data-testid="help-replay-finding"]')?.textContent,
		).toBe('チュートリアル')
	})

	it('@spec components/infrastructure/fan/web/global/page-help "Discovery help content" (guest)', async () => {
		const { host, titles, replays } = await render('discovery', 'ja', {
			signedIn: false,
		})
		const t = ja.pageHelp.discovery
		expect(titles).toEqual([
			t.findingSectionTitle,
			t.unfollowSectionTitle,
			ja.pageHelp.support.title,
		])
		const limit = host.querySelector('[data-testid="help-follow-limit"]')
		expect(limit?.textContent).toBe(t.limitGuest)
		expect(limit?.textContent).toContain('30組まで')
		expect(limit?.textContent).toContain('Sign Up')
		expect(replays).toEqual(['help-replay-finding'])
	})

	it('Discovery on the Concerts view: no replay of the bubble field moment', async () => {
		const { replays } = await render('discovery', 'ja', { view: 'concerts' })
		expect(replays).toEqual(['help-replay-concerts'])
	})

	it('@spec components/infrastructure/fan/web/global/page-help "Timetable help content"', async () => {
		const { host, titles, text } = await render('timetable')
		const t = ja.pageHelp.timetable

		expect(titles).toEqual([
			t.lanesSectionTitle,
			t.detailsSectionTitle,
			t.shareSectionTitle,
			ja.pageHelp.support.title,
		])
		expect(t.shareSectionTitle).toBe('タイムテーブルを共有')
		expect(text).toContain(t.shareDesc)
		// It names the action as the action menu does.
		expect(t.shareDesc).toContain(ja.actionMenu.share)
		expect(
			[...host.querySelectorAll('.page-help-lanes dt')].map((dt) => [
				dt.textContent,
				[...dt.classList].find((c) => c.startsWith('stage-')),
			]),
		).toEqual([
			['HOME', 'stage-home'],
			['NEAR', 'stage-near'],
			['AWAY', 'stage-away'],
		])
		expect(text).toContain(t.cardTip)
		// What puts a concert into the images, for a signed-in fan.
		expect(
			host.querySelector('[data-testid="help-share-how"]')?.textContent,
		).toBe('ライブの詳細でチケット状況を選ぶと、そのライブが画像に載るよ。')
		expect(t.shareDesc).toContain('フェス風の画像')
	})

	it('@spec components/infrastructure/fan/web/global/page-help "Timetable help content" (guest)', async () => {
		const { host, titles } = await render('timetable', 'ja', {
			signedIn: false,
		})

		expect(titles).toEqual([
			ja.pageHelp.timetable.lanesSectionTitle,
			ja.pageHelp.timetable.detailsSectionTitle,
			ja.pageHelp.support.title,
		])
		expect(host.querySelector('[data-testid="help-share-how"]')).toBeNull()
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Help text visible to touch device users"
	it('@spec components/infrastructure/fan/web/global/page-help "My Artists help content"', async () => {
		const { host, titles, text } = await render('my-artists')

		expect(titles).toEqual([
			'Hype（熱量） について',
			'Tier 表をシェア',
			'フォロー解除',
			'困ったときは',
		])
		expect(
			host.querySelector('[data-testid="help-follow-limit"]')?.textContent,
		).toBe(ja.pageHelp.myArtists.limitSignedIn)
		expect(text).toContain('Hype（熱量）で通知の範囲が変わります。')
		expect(text).toContain(ja.pageHelp.myArtists.shareDesc)
		for (const part of [
			'切り替え',
			'編集',
			'ドラッグ',
			'完了',
			'AWAY・NEARBY・HOME',
			ja.myArtists.tier.excluded,
			ja.myArtists.tier.share,
		]) {
			expect(ja.pageHelp.myArtists.shareDesc).toContain(part)
		}
		expect(text).toContain(
			'遠征してでも見たいアーティストは Away に設定してみましょう！',
		)
		expect(text).toContain(
			'リスト表示で画面下中央のアクションメニューから「編集」を選ぶと、各行に削除ボタンが表示され、フォローを解除できます。',
		)
		expect(text).not.toMatch(/スライダー|ヘッダー|長押し|右下/)
	})

	it('@spec components/infrastructure/fan/web/global/page-help "My Artists help content" (guest)', async () => {
		const { host } = await render('my-artists', 'ja', { signedIn: false })

		const limit = host.querySelector('[data-testid="help-follow-limit"]')
		expect(limit?.textContent).toBe(ja.pageHelp.myArtists.limitGuest)
		expect(limit?.textContent).toContain('30組')
		expect(limit?.textContent).toContain('Sign Up')
	})

	it.each(['discovery', 'timetable', 'my-artists'] as const)(
		'@spec components/infrastructure/fan/web/global/page-help "Contact from help" (%s)',
		async (page) => {
			const { host, titles } = await render(page)

			// The last section of the sheet, with a mail link to support.
			expect(titles.at(-1)).toBe('困ったときは')
			const last = [...host.querySelectorAll('.page-help-content')].at(-1)
			const contact = last?.querySelector('a')
			expect(contact?.getAttribute('href')).toBe(
				'mailto:support@liverty-music.app',
			)
			expect(last?.textContent).toContain('support@liverty-music.app')
		},
	)

	it('My Artists: 「チュートリアル」 in the Tier list section only with an artist under NEARBY or HOME', async () => {
		const withArtists = await render('my-artists')
		expect(withArtists.replays).toEqual(['help-replay-tier'])
		const without = await render('my-artists', 'ja', { tierReplayable: false })
		expect(without.replays).toEqual([])
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Help text available in all supported locales"
	it('My Artists in English', async () => {
		const { titles, text } = await render('my-artists', 'en')

		expect(titles).toEqual([
			'About Hype',
			'Sharing Your Tier List',
			'Unfollowing',
			"If you're stuck",
		])
		expect(text).toContain('Hype controls how far away you get notified.')
		expect(text).toContain(
			'On the list, choose Edit in the action menu at the bottom centre to show a remove button on each row and unfollow artists.',
		)
		expect(text).not.toMatch(/slider|header|long-press|bottom right/i)
	})

	// @spec components/infrastructure/fan/web/global/page-help "Tier content per row"
	// @spec components/infrastructure/fan/web/global/page-help "Semantic markup"
	// @spec components/infrastructure/fan/web/global/page-help "The flame count is read out"
	it('lists the four tiers in order; the eyes are hidden, the flames named with their count', async () => {
		for (const [lng, desc] of [
			[
				'ja',
				[
					'通知なし',
					'HOMEエリアのライブを通知',
					'近くのライブも通知',
					'全てのライブを通知',
				],
			],
			[
				'en',
				[
					'No notifications',
					'Notify for home-area concerts',
					'Notify for nearby concerts too',
					'Notify for every concert',
				],
			],
		] as const) {
			const { host } = await render('my-artists', lng)
			const rows = [...host.querySelectorAll('ul.help-hype-grid > li')]

			expect(
				rows.map((li) => [
					li.querySelector('.help-hype-icon')?.textContent,
					li.querySelector('.help-hype-label')?.textContent,
					li.querySelector('.help-hype-desc')?.textContent,
				]),
			).toEqual([
				['👀', 'Watch', desc[0]],
				['🔥', 'Home', desc[1]],
				['🔥🔥', 'Nearby', desc[2]],
				['🔥🔥🔥', 'Away', desc[3]],
			])
			const icons = [...host.querySelectorAll('.help-hype-icon')]
			expect(icons[0].getAttribute('aria-hidden')).toBe('true')
			expect(
				icons
					.slice(1)
					.map((icon) => [
						icon.getAttribute('role'),
						icon.getAttribute('aria-label'),
					]),
			).toEqual(
				(lng === 'ja'
					? ['炎 1 つ', '炎 2 つ', '炎 3 つ']
					: ['1 flame', '2 flames', '3 flames']
				).map((name) => ['img', name]),
			)
			expect(host.textContent).not.toContain('全国')
		}
	})
})
