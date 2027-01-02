import { I18nConfiguration } from '@aurelia/i18n'
import { createFixture } from '@aurelia/testing'
import { OSS_LICENSE_PACKAGES } from 'virtual:oss-licenses'
import { describe, expect, it } from 'vitest'

import pkg from '../../package.json'
import { LegalDocument } from '../../src/components/legal-document/legal-document'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { CommercialTransactionsRoute } from '../../src/routes/legal/commercial-transactions-route'
import { LicensesRoute } from '../../src/routes/legal/licenses-route'
import { SELLER_DISCLOSURE } from '../../src/routes/legal/seller-disclosure'

/**
 * Smoke test for the public `/legal/*` documents. Mounts each document with the
 * REAL i18n resource bundles (not a mock) so it verifies that every document
 * actually renders its hand-authored content in both Japanese and English — the
 * acceptance criterion for the add-legal-documents change (task 5.3 / the
 * "Legal documents are localized" requirement).
 *
 * `lng` is pinned per fixture (no language detector) so each case renders a
 * single, deterministic locale.
 */
function i18nFor(lng: 'ja' | 'en') {
	return I18nConfiguration.customize((options) => {
		options.initOptions = {
			lng,
			resources: { ja: { translation: ja }, en: { translation: en } },
			fallbackLng: 'ja',
			supportedLngs: ['ja', 'en'],
			interpolation: { escapeValue: false },
		}
	})
}

// Localized title each document must surface, used as the render assertion.
const EXPECTED = {
	terms: { ja: '利用規約', en: 'Terms of Service' },
	privacy: { ja: 'プライバシーポリシー', en: 'Privacy Policy' },
} as const

describe('legal documents render in ja and en', () => {
	for (const docKey of ['terms', 'privacy'] as const) {
		for (const lng of ['ja', 'en'] as const) {
			it(`renders the ${docKey} document in ${lng}`, async () => {
				const fixture = await createFixture
					.html(`<legal-document doc-key="${docKey}"></legal-document>`)
					.deps(i18nFor(lng), LegalDocument)
					.build().started

				const text = fixture.appHost.textContent ?? ''
				// Title is present (the document rendered in this locale)...
				expect(text).toContain(EXPECTED[docKey][lng])
				// ...and the signal-reactive sections array rendered at least
				// one section heading rather than collapsing to an empty list.
				expect(
					fixture.appHost.querySelectorAll('.legal-section').length,
				).toBeGreaterThan(0)
			})
		}
	}
})

// The categories of collected data and the purposes the Privacy Policy states.
const PRIVACY_COLLECTED = {
	ja: {
		categories: [
			'アカウント情報',
			'HOMEエリア',
			'フォロー中のアーティスト',
			'言語設定',
			'プッシュ通知の購読情報',
			'利用状況の分析データ',
			'エラー情報（発生した不具合の内容、画面、その直前の操作）',
			'購入に関する情報（注文、チケット、本人確認のための氏名・電話番号、決済の参照番号）',
			'プランに関する情報 (選んだプラン、契約の期間、お支払いの状態、決済の参照番号)',
			'購入の経路（紹介リンクに含まれる紹介コード）',
		],
		purposes: [
			'不具合の検出と修正',
			'購入に関する情報を用いたチケットの発行、入場時の購入者の本人確認および返金の対応',
			'プランのお支払いの受付、更新、変更および解約の処理',
			'どの紹介リンクから購入されたかの計測、および紹介コードごとの購入数の公演の主催者への報告',
		],
		lastUpdated: '2027年1月2日',
	},
	en: {
		categories: [
			'Account information',
			'Home area',
			'Artists you follow',
			'Language preference',
			'Push notification subscription information',
			'Usage analytics data',
			'Error reports (what failed, on which screen, and the steps just before it)',
			'Purchase information (orders, tickets, the full name and phone number given for identity verification, and payment reference numbers)',
			'Plan information (the plan you chose, its period, the payment status, and payment reference numbers)',
			'Purchase route (the referral code in the referral link you came from)',
		],
		purposes: [
			'Detecting and fixing defects',
			"Issuing tickets, checking the buyer's identity at entry, and handling refunds, using the purchase information",
			'Taking the payment for a plan, and processing its renewal, change and cancellation',
			'Measuring which referral links led to purchases, and reporting the number of purchases per referral code to the organizer of the event',
		],
		lastUpdated: 'January 2, 2027',
	},
} as const

describe('Privacy Policy states the collected data and purposes', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`lists purchase records and the purchase route in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Collected data and purposes are stated"
			const fixture = await createFixture
				.html('<legal-document doc-key="privacy"></legal-document>')
				.deps(i18nFor(lng), LegalDocument)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			const expected = PRIVACY_COLLECTED[lng]
			for (const category of expected.categories) {
				expect(text).toContain(category)
			}
			for (const purpose of expected.purposes) {
				expect(text).toContain(purpose)
			}
			expect(text).toContain(expected.lastUpdated)
		})
	}
})

// What the Privacy Policy says about recipients, the PostHog transfer and the
// fan's rights, per language.
const PRIVACY_DISCLOSURES = {
	ja: {
		// Search words stay on our server since artist search reads a local
		// copy of the music catalog (OpenSpec change mirror-musicbrainz-catalog).
		notSent: '検索欄に入力された言葉',
		recipients: [
			'PostHog (プロダクト分析およびエラー情報の収集)。米国の PostHog, Inc. が運営します',
			'Resend（メール配信）',
			'Google（Firebase Cloud Messaging / Web Push によるプッシュ通知配信）',
			'Google（Gemini / Vertex AI によるライブ情報の検索）',
			'送信先：Google (Google Fonts)',
			'送信先：Stripe (プランのお支払い、購入手続き、抽選申込および公式リセール申込の画面)',
		],
		crossBorder:
			'利用状況の分析データおよびエラー情報を、米国の PostHog, Inc. に移転します',
		posthog: [
			'データは EU (ドイツ) のデータセンターに保存され、米国その他の国で取り扱われることがあります',
			'同法が求める措置に相当する措置を PostHog, Inc. が継続して講じることを契約で定めています',
			'この措置の内容は、お問い合わせいただいた場合に遅滞なくお知らせします',
		],
		transferred: [
			'Cookie および localStorage を通じて端末で取得される、見た画面や操作の記録',
			'本サービスが保存する記録 (アカウントの作成、ログイン、フォロー、チケット状況、通知の設定、抽選の結果、購入、入場、プランの記録。ユーザーIDを付けます)',
			'およびエラー情報 (発生した不具合の内容、画面。「画面の利用状況を共有する」がオンの間は、その直前の操作も含みます)',
			'本サービスの改善および効果測定を目的とするプロダクト分析',
			'ならびに不具合の検出と修正',
		],
		rights: [
			'「画面の利用状況を共有する」をオフにすると、見た画面や操作の記録の送信を停止します',
			'アカウントの作成、ログイン、フォロー、チケット状況、通知の設定、抽選の結果、購入、入場、プランの記録は、本サービスの提供のために保存するものであり、オフの間も本サービスの改善のための分析に利用します',
			'「画面の利用状況を共有する」がオフの間も、不具合の検出と修正のため、エラー情報は送信します。',
			'このエラー情報には、利用者または端末を識別する情報と、直前の操作を含めません。',
			'開示、訂正、追加、削除、利用停止等を請求することができます',
			'support@liverty-music.app',
		],
	},
	en: {
		notSent: 'the words entered in the search field',
		recipients: [
			'PostHog (product analytics and error reports), operated by PostHog, Inc. in the United States',
			'Resend (email delivery)',
			'Google (push notification delivery via Firebase Cloud Messaging / Web Push)',
			'Google (concert information search via Gemini / Vertex AI)',
			'Recipient: Google (Google Fonts)',
			'Recipient: Stripe (on the plan payment, checkout, lottery entry and official resale entry screens)',
		],
		crossBorder:
			'transfers usage analytics data and error reports to PostHog, Inc. in the United States',
		posthog: [
			'The data is stored in a data center in the EU (Germany) and may be handled in the United States and other countries',
			'our contract with PostHog, Inc. requires it to keep taking measures equivalent to those the APPI requires',
			'We will tell you about these measures without delay if you contact us',
		],
		transferred: [
			'records of the screens you see and what you do on them, taken on your device via cookies and localStorage',
			'records the Service keeps (creating your account, signing in, follows, ticket journeys, notification settings, lottery results, purchases, admissions and plans), with your user ID',
			'and error reports (what failed and on which screen, and, while "Share screen usage" is on, the steps just before it)',
			'product analytics: improving the Service and measuring its effectiveness',
			'and detecting and fixing defects',
		],
		rights: [
			'Turning off "Share screen usage" in Settings stops sending records of the screens you see and what you do on them',
			'Records of creating your account, signing in, follows, ticket journeys, notification settings, lottery results, purchases, admissions and plans are kept to provide the Service, and we use them in our analysis to improve the Service while it is off as well',
			'While "Share screen usage" is off, error reports are still sent, to detect and fix defects.',
			'Those reports contain nothing that identifies you or your device, and nothing about what you did just before.',
			'disclose, correct, add to, delete, or suspend the use of your personal information',
			'support@liverty-music.app',
		],
	},
} as const

async function privacyText(lng: 'ja' | 'en'): Promise<string> {
	const fixture = await createFixture
		.html('<legal-document doc-key="privacy"></legal-document>')
		.deps(i18nFor(lng), LegalDocument)
		.build().started
	return fixture.appHost.textContent ?? ''
}

describe('Privacy Policy discloses recipients, transfers and rights', () => {
	for (const lng of ['ja', 'en'] as const) {
		const expected = PRIVACY_DISCLOSURES[lng]

		it(`names the third-party recipients and the PostHog transfer in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Third-party transfer and cross-border processing are disclosed"
			const text = await privacyText(lng)
			for (const recipient of expected.recipients) {
				expect(text).toContain(recipient)
			}
			expect(text).not.toContain(expected.notSent)
			// Similar artists are read from our database, so nothing is sent to
			// ListenBrainz (OpenSpec change keep-similar-artists-in-own-db).
			expect(text).not.toContain('ListenBrainz')
			expect(text).toContain(expected.crossBorder)
		})

		it(`names PostHog's country, where the data is stored and the basis in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "PostHog is named as a cross-border recipient with country, categories, and purpose"
			const text = await privacyText(lng)
			for (const part of expected.posthog) {
				expect(text).toContain(part)
			}
		})

		it(`lists the data taken on the device and the records the service keeps in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Both origins of the data are listed"
			const text = await privacyText(lng)
			for (const part of expected.transferred) {
				expect(text).toContain(part)
			}
		})

		it(`names no wrong company and no adequacy designation in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "No wrong company or basis"
			const notice = { ja, en }[lng].onboarding.consent
			for (const text of [await privacyText(lng), JSON.stringify(notice)]) {
				expect(text).not.toMatch(
					/klant|netherlands|オランダ|adequacy|十分性|equivalent standard/i,
				)
			}
		})

		it(`explains what the setting stops and the contact for requests in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Consent withdrawal and rights are explained"
			const text = await privacyText(lng)
			for (const part of expected.rights) {
				expect(text).toContain(part)
			}
		})
	}
})

// What the Privacy Policy says about session recordings, per language.
const RECORDING_DISCLOSURES = {
	ja: [
		'画面操作の記録（セッションリプレイ）も上記の利用状況の分析データとともに PostHog, Inc. に移転します',
		'画面上のすべての文字と入力内容を伏せ字にし',
		'購入手続き、抽選申込、公式リセール申込、本人確認および設定の各画面は記録しません',
		'記録の目的は本サービスの改善です',
		'設定画面の「画面操作ログを共有する」をオフにすると、記録は停止します',
	],
	en: [
		'recordings of your screens (session replay) are also transferred to PostHog, Inc.',
		'all text on screen and every input value are masked',
		'the checkout, lottery entry, official resale entry, identity verification and Settings screens are never recorded',
		'Recordings are used to improve the Service',
		'Turning off "Share screen interaction logs" in Settings stops recording',
	],
} as const

describe('Privacy Policy discloses session recordings', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`states masked recordings, unrecorded screens and how to stop in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Recording disclosed"
			const text = await privacyText(lng)
			for (const part of RECORDING_DISCLOSURES[lng]) {
				expect(text).toContain(part)
			}
		})
	}
})

describe('text that points at the Settings switches', () => {
	for (const [lng, bundle] of [
		['ja', ja],
		['en', en],
	] as const) {
		it(`names them by the labels Settings shows in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Consent withdrawal and rights are explained"
			const { toggleLabel, sessionReplayLabel } = bundle.settings.analytics
			const quoted = (label: string) =>
				lng === 'ja' ? `「${label}」` : `"${label}"`
			for (const text of [
				await privacyText(lng),
				bundle.onboarding.consent.optOut.description,
			]) {
				expect(text).toContain(quoted(toggleLabel))
				expect(text).toContain(quoted(sessionReplayLabel))
			}
		})
	}
})

// What the Privacy Policy says about deleting an account, per language.
const WITHDRAWAL_DISCLOSURES = {
	ja: [
		// How to delete.
		'設定画面の「アカウントを削除」から、いつでもアカウントを削除して退会できます',
		// What blocks it.
		'開催前の公演のチケット、出品中のリセール、抽選待ちの応募、抽選待ちの公式リセールの申し込み、または手続き中の購入があるときは、それらが終わるまで削除できません',
		// What is removed.
		'アカウント、ニックネーム、ログイン情報（パスキーを含む）、フォロー中のアーティスト、通知の設定および本人確認の結果を削除します',
		// What is kept, for how many years and why.
		'注文およびチケットの取引記録は、会計、税務および紛争への対応のため、アカウントの削除後も7年間保管します',
		// What happens to analytics data.
		'すでに取得した利用状況の分析データは、利用者個人を識別できない状態で保持します',
	],
	en: [
		'You can delete your account and leave the Service at any time from "Delete account" in Settings',
		'While you have a ticket for an upcoming concert, a resale listing on sale, a lottery entry or an official resale entry awaiting its draw or a purchase being paid, your account cannot be deleted until those are finished',
		'removes your account, your nickname, your sign-in (including your passkeys), the artists you follow, your notification settings and your identity verification result',
		'Records of orders and tickets are kept for 7 years after your account is deleted, for accounting, tax and dispute handling',
		'Usage analytics data already collected is kept in a form that no longer identifies you',
	],
} as const

describe('Privacy Policy discloses what remains after withdrawal', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`@spec components/infrastructure/fan/web/global/legal-document "Account deletion disclosed" (${lng})`, async () => {
			const text = await privacyText(lng)
			const [how, blockers, removed] = WITHDRAWAL_DISCLOSURES[lng]
			for (const part of [how, blockers, removed]) {
				expect(text).toContain(part)
			}
		})

		it(`states how to delete, the blockers, what is removed and kept, and analytics in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Withdrawal disclosed"
			const text = await privacyText(lng)
			for (const part of WITHDRAWAL_DISCLOSURES[lng]) {
				expect(text).toContain(part)
			}
		})
	}
})

// What the Privacy Policy says about Stripe, per language: the processor, the
// transfer, the screens that send data to it and the retention of records.
const STRIPE_DISCLOSURES = {
	ja: [
		'Stripe (決済の処理、不正利用の防止およびお支払いに関するメールの送信)',
		'ストライプジャパン株式会社および米国の Stripe, LLC が運営します',
		'米国の Stripe, LLC に個人データを移転します',
		'利用者が入力した決済情報 (カード情報等)、メールアドレス、ユーザーIDおよび請求の履歴',
		'移転の目的は決済の処理、不正利用の防止およびお支払いに関するメールの送信です',
		'送信先：Stripe (プランのお支払い、',
		'決済に関する記録は、会計および税務への対応のため、取引があった年の翌年3月15日の翌日から7年間保管します',
	],
	en: [
		'Stripe (payment processing, fraud prevention and emails about payments)',
		'run by Stripe Japan, Inc. and Stripe, LLC (United States)',
		'transfers personal data to Stripe, LLC in the United States',
		'the payment details you enter (such as card details), your email address, your user ID and your billing history',
		'for processing payments, preventing fraudulent use and sending you emails about payments',
		'Recipient: Stripe (on the plan payment,',
		'Payment records are kept for 7 years from the day after March 15 of the year following the transaction',
	],
} as const

describe('Privacy Policy discloses Stripe', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`names the processor, the transfer, the plan payment and the retention in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Stripe disclosed before a plan is paid"
			// @spec components/infrastructure/fan/web/global/legal-document "Transfer to the United States"
			const text = await privacyText(lng)
			for (const part of STRIPE_DISCLOSURES[lng]) {
				expect(text).toContain(part)
			}
		})
	}
})

// The limit of liability for ordinary negligence, and the ground it must not
// give, per language.
const LIABILITY = {
	ja: {
		limit:
			'当方の軽過失による損害賠償責任は、利用者に現実に生じた直接かつ通常の損害に限定されるものとします',
		free: '無償',
		lastUpdated: '2026年12月28日',
	},
	en: {
		limit:
			'limited to the direct and ordinary damages actually incurred by the user',
		free: 'free of charge',
		lastUpdated: 'December 28, 2026',
	},
} as const

describe('Terms of Service limit the liability for paid plans too', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`states the limit without calling the service free in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Limit of liability"
			const fixture = await createFixture
				.html('<legal-document doc-key="terms"></legal-document>')
				.deps(i18nFor(lng), LegalDocument)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			expect(text).toContain(LIABILITY[lng].limit)
			expect(text).not.toContain(LIABILITY[lng].free)
			expect(text).toContain(LIABILITY[lng].lastUpdated)
			await fixture.stop(true)
		})
	}
})

describe('Licenses and Credits page renders in ja and en', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`renders the generated package list in ${lng}`, async () => {
			const fixture = await createFixture
				.html('<licenses-route></licenses-route>')
				.deps(i18nFor(lng), LicensesRoute)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			expect(text).toContain(
				lng === 'ja' ? 'ライセンスとクレジット' : 'Licenses & Credits',
			)
			// The build-time generated artifact yielded a non-empty list.
			expect(
				fixture.appHost.querySelectorAll('.licenses-item').length,
			).toBeGreaterThan(0)
		})
	}
})

describe('the image credit on the Licenses and Credits page', () => {
	const EXPECTED = {
		ja: { heading: '画像提供' },
		en: { heading: 'Image credits' },
	} as const

	for (const lng of ['ja', 'en'] as const) {
		// @spec components/infrastructure/fan/web/global/legal-document "Credit shown"
		// @spec components/infrastructure/fan/web/global/legal-document "Language"
		it(`names fanart.tv and the licence, and links to both, in ${lng}`, async () => {
			const fixture = await createFixture
				.html('<licenses-route></licenses-route>')
				.deps(i18nFor(lng), LicensesRoute)
				.build().started

			const section = fixture.appHost.querySelector(
				'section[aria-labelledby="image-credits-title"]',
			)
			expect(section).not.toBeNull()
			expect(section?.querySelector('h2')?.textContent).toBe(
				EXPECTED[lng].heading,
			)
			expect(section?.textContent).toContain('fanart.tv')
			expect(section?.textContent).toContain('Creative Commons Attribution 3.0')
			const links = [...(section?.querySelectorAll('a') ?? [])].map((a) => ({
				href: a.getAttribute('href'),
				rel: a.getAttribute('rel'),
				target: a.getAttribute('target'),
			}))
			expect(links).toEqual([
				{
					href: 'https://fanart.tv',
					rel: 'noopener noreferrer',
					target: '_blank',
				},
				{
					href: 'https://creativecommons.org/licenses/by/3.0/',
					rel: 'noopener noreferrer',
					target: '_blank',
				},
			])
		})
	}
})

// What the Terms of Service say about official resale, per language.
const TERMS_RESALE = {
	ja: [
		'第7条 (公式リセール)',
		'その席種が完売した場合にのみ開始されます',
		'完売しなかった席種には公式リセールはなく',
		'公演日の前日まで毎日、会場の現地時間の12:00に行い',
		'最後の抽選を公式リセールの締切（開演の4時間前）に行います',
		'すべてまとめて割り当てるか、まったく割り当てないか',
		'当選した場合にのみ請求され',
		'抽選を待っている間は取り消せます',
		'入場開始（開演の3時間前）までに請求できなかった場合、その当選は取り消されます',
		'出品の受付は、公式リセールの締切（開演の4時間前）に締め切られます',
		'抽選で割り当てられるまで取り消せます',
		'請求されないまま取引が終了した場合を除き、入場に使えません',
		'10%のリセール手数料',
		'購入時に利用したカードへ返金されます',
		'リセール手数料は返金されません',
	],
	en: [
		'7. Official Resale',
		'opens for a seat type of a concert only when that seat type sells out',
		'A seat type that does not sell out has no official resale',
		'allocated by a draw every day at 12:00 local time at the venue up to the day before the event',
		'a last time at the resale deadline, 4 hours before the start time',
		'allocated all together or not at all',
		'it is charged only if you win',
		'withdraw an application while it waits for a draw',
		'before admission opens, 3 hours before the start time, the win is cancelled',
		'Listing closes at the resale deadline, 4 hours before the start time',
		'until a draw allocates it',
		'cannot be used for entry unless the sale ends without a charge',
		'a resale fee of 10%',
		'to the card you paid with',
		'the resale fee is not refunded',
	],
} as const

describe('Terms of Service state the official resale rules', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`has the official resale article in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Resale article present"
			// @spec components/infrastructure/fan/web/global/legal-document "Draw time at the venue"
			const fixture = await createFixture
				.html('<legal-document doc-key="terms"></legal-document>')
				.deps(i18nFor(lng), LegalDocument)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			for (const phrase of TERMS_RESALE[lng]) {
				expect(text).toContain(phrase)
			}
			// The draw is at the venue's local time, never Japan time.
			expect(text).not.toContain(
				lng === 'ja' ? '12:00（日本時間）' : '12:00 Japan time',
			)
		})
	}
})

describe('the open-source licence list is generated from the shipped dependencies', () => {
	const listed = new Set(OSS_LICENSE_PACKAGES.map((p) => p.name))

	for (const lng of ['ja', 'en'] as const) {
		// @spec components/infrastructure/fan/web/global/legal-document "License list reflects the production bundle"
		it(`shows each generated package with its licence name in ${lng}`, async () => {
			const fixture = await createFixture
				.html('<licenses-route></licenses-route>')
				.deps(i18nFor(lng), LicensesRoute)
				.build().started

			const items = [
				...fixture.appHost.querySelectorAll('.licenses-list .licenses-item'),
			]
			expect(items).toHaveLength(OSS_LICENSE_PACKAGES.length)
			for (const entry of OSS_LICENSE_PACKAGES.slice(0, 25)) {
				const item = items.find((i) => i.textContent?.includes(entry.name))
				expect(item, entry.name).toBeDefined()
				expect(
					item?.querySelector('.licenses-license')?.textContent?.trim(),
				).toBe(entry.license)
			}
			// The attribution: the publisher and the licence text, where a package
			// declares them (the licence text is behind a <details>).
			const withPublisher = OSS_LICENSE_PACKAGES.find((p) => p.publisher)
			const withText = OSS_LICENSE_PACKAGES.find((p) => p.licenseText)
			expect(withPublisher).toBeDefined()
			expect(withText).toBeDefined()
			const publisherItem = items.find((i) =>
				i.textContent?.includes(withPublisher?.name ?? ''),
			)
			expect(
				publisherItem?.querySelector('.licenses-publisher')?.textContent,
			).toBe(withPublisher?.publisher)
			const textItem = items.find((i) =>
				i.textContent?.includes(withText?.name ?? ''),
			)
			expect(textItem?.querySelector('.licenses-text-body')?.textContent).toBe(
				withText?.licenseText,
			)
		})
	}

	// @spec components/infrastructure/fan/web/global/legal-document "License list reflects the production bundle"
	it('lists every production dependency', () => {
		for (const name of Object.keys(pkg.dependencies)) {
			expect(listed.has(name), `${name} is a production dependency`).toBe(true)
		}
	})
})

// What the Terms of Service say per scenario of the resale and plan articles.
const TERMS_BY_SCENARIO = {
	ja: {
		'Ways an application ends disclosed': [
			'申し込みは、抽選を待っている間は取り消せます',
			'カードの確保が請求できる前に期限切れとなる申し込みは終了し、あらためて申し込むことができます',
			'入場開始（開演の3時間前）までに請求できなかった場合、その当選は取り消されます',
		],
		"Listed ticket's rules disclosed": [
			'出品の受付は、公式リセールの締切（開演の4時間前）に締め切られます',
			'締切までに割り当てられなかったチケットは、そのまま利用者のものとして入場に使えます',
			'出品したチケットが割り当てられる保証はありません',
			'出品は、抽選で割り当てられるまで取り消せます',
		],
		'Fee kept after a cancelled concert disclosed': [
			'券面価格から10%のリセール手数料を差し引いた金額',
			'公式リセールが完了した後に公演が中止になった場合でも、リセール手数料は返金されません',
		],
		'Follows over a lower limit disclosed': [
			'あらかじめフォローを続けるアーティストを選ぶことができます',
			'Hype の高い順に上限の数までのアーティストを残し、残りのフォローを外します',
			'1日 (日本時間の0時から24時まで) に50組まで',
		],
	},
	en: {
		'Ways an application ends disclosed': [
			'You can withdraw an application while it waits for a draw',
			'whose hold on your card would expire before it could be charged ends, and you can apply again',
			'before admission opens, 3 hours before the start time, the win is cancelled',
		],
		"Listed ticket's rules disclosed": [
			'Listing closes at the resale deadline, 4 hours before the start time',
			'stays yours and remains valid for entry',
			'A sale of a listed ticket is not guaranteed',
			'You can withdraw a listing until a draw allocates it',
		],
		'Fee kept after a cancelled concert disclosed': [
			'the face value minus a resale fee of 10%',
			'If the concert is cancelled after an official resale is completed, the resale fee is not refunded',
		],
		'Follows over a lower limit disclosed': [
			'you may choose beforehand which artists to keep following',
			'the artists with the highest Hype are kept up to the limit and the others are unfollowed',
			'at most 50 artists a day',
		],
	},
} as const

describe('Terms of Service state each rule of official resale and the plans', () => {
	const expectTerms = async (
		lng: 'ja' | 'en',
		scenario: keyof (typeof TERMS_BY_SCENARIO)['ja'],
	) => {
		const fixture = await createFixture
			.html('<legal-document doc-key="terms"></legal-document>')
			.deps(i18nFor(lng), LegalDocument)
			.build().started
		const text = fixture.appHost.textContent ?? ''
		for (const phrase of TERMS_BY_SCENARIO[lng][scenario]) {
			expect(text).toContain(phrase)
		}
		await fixture.stop(true)
	}

	for (const lng of ['ja', 'en'] as const) {
		it(`@spec components/infrastructure/fan/web/global/legal-document "Ways an application ends disclosed" (${lng})`, () =>
			expectTerms(lng, 'Ways an application ends disclosed'))
		it(`@spec components/infrastructure/fan/web/global/legal-document "Listed ticket's rules disclosed" (${lng})`, () =>
			expectTerms(lng, "Listed ticket's rules disclosed"))
		it(`@spec components/infrastructure/fan/web/global/legal-document "Fee kept after a cancelled concert disclosed" (${lng})`, () =>
			expectTerms(lng, 'Fee kept after a cancelled concert disclosed'))
		it(`@spec components/infrastructure/fan/web/global/legal-document "Follows over a lower limit disclosed" (${lng})`, () =>
			expectTerms(lng, 'Follows over a lower limit disclosed'))
	}
})

// What the plan article of the Terms must state, phrase by phrase.
const TERMS_PLAN = {
	ja: [
		'第8条 (プラン)',
		'LIVE HOUSE は30組まで無料、HALL は50組まで月300円 (税込)、ARENA は100組まで月700円 (税込)',
		'解約するまで毎月自動で更新',
		'より大きいプランへの変更はすぐに適用され',
		'より小さいプランへの変更と解約は、お支払い済みの期間の終わりに適用されます',
		'残りの期間分の料金は返金しません',
		'再試行の後も回収できなかった場合、有料プランは終了し',
		'あらかじめフォローを続けるアーティストを選ぶことができます',
		'Hype の高い順に上限の数までのアーティストを残し、残りのフォローを外します',
		'1日 (日本時間の0時から24時まで) に50組まで',
		'アカウントを削除すると、有料プランはすぐに終了し',
	],
	en: [
		'8. Plans',
		'LIVE HOUSE, up to 30 artists, free; HALL, up to 50 artists, ¥300 a month (tax included); ARENA, up to 100 artists, ¥700 a month (tax included)',
		'renews automatically every month until you cancel it',
		'A change to a bigger plan applies at once',
		'A change to a smaller plan and a cancellation apply at the end of the period you paid for',
		'Nothing is refunded for the rest of a period',
		"cannot be collected after the payment service's retries, the paid plan ends",
		'you may choose beforehand which artists to keep following',
		'the artists with the highest Hype are kept up to the limit and the others are unfollowed',
		'at most 50 artists a day',
		'When you delete your account, a paid plan ends at once',
	],
} as const

describe('Terms of Service state the follow plan terms', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`@spec components/infrastructure/fan/web/global/legal-document "Plan article present" (${lng})`, async () => {
			const fixture = await createFixture
				.html('<legal-document doc-key="terms"></legal-document>')
				.deps(i18nFor(lng), LegalDocument)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			for (const phrase of TERMS_PLAN[lng]) {
				expect(text).toContain(phrase)
			}
			expect(text).not.toMatch(/\bAI\b/)
			await fixture.stop(true)
		})
	}
})

// The disclosure, row by row: the seller rows, then the plan terms.
const DISCLOSURE = {
	ja: {
		title: '特定商取引法に基づく表記',
		onRequest: '請求があった場合、遅滞なく開示します',
		rows: {
			tradeName: '屋号',
			seller: '販売業者の氏名',
			address: '所在地',
			phone: '電話番号',
			email: 'メールアドレス',
			price:
				'HALL: 月300円 (税込、1年間で3,600円)、ARENA: 月700円 (税込、1年間で8,400円)。LIVE HOUSE は無料です。',
			term: '解約するまで毎月自動で更新されます',
			payment: 'クレジットカード',
			paymentTiming:
				'初月分はお申し込みの時点で、翌月以降は毎月お申し込み日と同じ日',
			delivery: 'お支払いの完了後、すぐにご利用いただけます。',
			cancel: 'いつでも変更・解約できます',
			refund: '残りの期間分の返金はいたしません',
		},
	},
	en: {
		title: 'Specified Commercial Transactions Act',
		onRequest: 'Disclosed without delay on request',
		rows: {
			tradeName: 'Trade name',
			seller: "Seller's name",
			address: 'Address',
			phone: 'Phone number',
			email: 'Email',
			price:
				'HALL: ¥300/month (¥3,600 a year, tax incl.), ARENA: ¥700/month (¥8,400 a year, tax incl.). LIVE HOUSE is free.',
			term: 'renews every month until you cancel',
			payment: 'Credit card',
			paymentTiming:
				'The first month when you apply, then every month on the same day.',
			delivery: 'As soon as the payment completes.',
			cancel: 'Change or cancel at any time',
			refund: 'the rest of a period is not refunded',
		},
	},
} as const

describe('the 特商法 表記 discloses the seller and the plan terms', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`@spec components/infrastructure/fan/web/global/legal-document "Disclosure content" (${lng})`, async () => {
			const fixture = await createFixture
				.html('<commercial-transactions-route></commercial-transactions-route>')
				.deps(i18nFor(lng), CommercialTransactionsRoute)
				.build().started
			const host = fixture.appHost
			const row = (key: string) =>
				host.querySelector(`[data-row="${key}"]`)?.textContent ?? ''

			expect(host.querySelector('h1')?.textContent).toContain(
				DISCLOSURE[lng].title,
			)
			for (const [key, phrase] of Object.entries(DISCLOSURE[lng].rows)) {
				expect(row(key)).toContain(phrase)
			}
			expect(row('email')).toContain(SELLER_DISCLOSURE.email)
			await fixture.stop(true)
		})

		it(`@spec components/infrastructure/fan/web/global/legal-document "Payment and cancellation disclosed" (${lng})`, async () => {
			const fixture = await createFixture
				.html('<commercial-transactions-route></commercial-transactions-route>')
				.deps(i18nFor(lng), CommercialTransactionsRoute)
				.build().started
			const { payment, paymentTiming, delivery, cancel, refund } =
				DISCLOSURE[lng].rows
			for (const [key, phrase] of Object.entries({
				payment,
				paymentTiming,
				delivery,
				cancel,
				refund,
			})) {
				expect(
					fixture.appHost.querySelector(`[data-row="${key}"]`)?.textContent,
				).toContain(phrase)
			}
			expect(
				fixture.appHost.querySelector('[data-row="cancel"]')?.textContent,
			).toContain(
				lng === 'ja'
					? '解約しても、お支払い済みの期間の終わりまでは今のプランのまま'
					: 'you keep your plan until the end of the period you paid for',
			)
			await fixture.stop(true)
		})

		it(`@spec components/infrastructure/fan/web/global/legal-document "Details disclosed on request" (${lng})`, async () => {
			const fixture = await createFixture
				.html('<commercial-transactions-route></commercial-transactions-route>')
				.deps(i18nFor(lng), CommercialTransactionsRoute)
				.build().started
			const value = (key: string) =>
				fixture.appHost.querySelector(`[data-row="${key}"] dd`)?.textContent

			expect(value('tradeName')).toBe('pannpers.dev')
			for (const key of ['seller', 'address', 'phone']) {
				expect(value(key)).toBe(DISCLOSURE[lng].onRequest)
			}
			expect(
				fixture.appHost.querySelector('[data-row="responsible"]'),
			).toBeNull()
			await fixture.stop(true)
		})
	}
})

describe('Legal pages give the support address', () => {
	const PAGES = {
		terms: {
			html: '<legal-document doc-key="terms"></legal-document>',
			element: LegalDocument,
		},
		privacy: {
			html: '<legal-document doc-key="privacy"></legal-document>',
			element: LegalDocument,
		},
		'commercial transactions': {
			html: '<commercial-transactions-route></commercial-transactions-route>',
			element: CommercialTransactionsRoute,
		},
	}
	for (const [name, { html, element }] of Object.entries(PAGES)) {
		for (const lng of ['ja', 'en'] as const) {
			it(`@spec components/infrastructure/fan/web/global/legal-document "Contact address" (${name}, ${lng})`, async () => {
				const fixture = await createFixture
					.html(html)
					.deps(i18nFor(lng), element)
					.build().started

				// Every address the page gives, so a personal one left beside the
				// support address fails too.
				// Element by element, so a line's address does not run into the
				// next line's first word.
				const addresses = [...fixture.appHost.querySelectorAll('*')]
					.flatMap((el) => [...el.childNodes])
					.filter((node) => node.nodeType === Node.TEXT_NODE)
					.flatMap(
						(node) =>
							node.textContent?.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [],
					)
				expect(addresses.length).toBeGreaterThan(0)
				expect(new Set(addresses)).toEqual(
					new Set(['support@liverty-music.app']),
				)
				await fixture.stop(true)
			})
		}
	}
})

// What the Privacy Policy says about the nickname, per language.
const DISPLAY_NAME = {
	ja: [
		'・ニックネーム (任意。利用者が設定した場合に取得し、利用者がシェアする画像に表示します)',
		'・利用者がシェアする画像へのニックネームの表示',
		'アカウント、ニックネーム、ログイン情報',
	],
	en: [
		'- Nickname (optional; collected when you set one, and shown on the images you share)',
		'- Showing your nickname on the images you share',
		'removes your account, your nickname, your sign-in',
	],
} as const

describe('Privacy Policy discloses the nickname', () => {
	for (const lng of ['ja', 'en'] as const) {
		it(`lists it as optional, its use and its removal in ${lng}`, async () => {
			// @spec components/infrastructure/fan/web/global/legal-document "Display name in the policy"
			const fixture = await createFixture
				.html('<legal-document doc-key="privacy"></legal-document>')
				.deps(i18nFor(lng), LegalDocument)
				.build().started

			const text = fixture.appHost.textContent ?? ''
			for (const line of DISPLAY_NAME[lng]) expect(text).toContain(line)
		})
	}
})
