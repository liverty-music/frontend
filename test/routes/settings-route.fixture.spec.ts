import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import {
	loadEmailVerificationResume,
	saveEmailVerificationResume,
} from '../../src/adapter/storage/email-verification-storage'
import { IAppConfig } from '../../src/config/app-config'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { IdentityVerification } from '../../src/entities/identity-verification'
import type { User } from '../../src/entities/user'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IConsentService } from '../../src/lib/consent/consent-service'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { SettingsRoute } from '../../src/routes/settings/settings-route'
import { IActionMenuService } from '../../src/services/action-menu-service'
import { IAudioEngine } from '../../src/services/audio-engine'
import { IAuthService } from '../../src/services/auth-service'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IFreshSignInService } from '../../src/services/fresh-sign-in-service'
import {
	IIdentityVerificationService,
	type VerificationFailure,
} from '../../src/services/identity-verification-service'
import { IPushService } from '../../src/services/push-service'
import { IPwaInstallService } from '../../src/services/pwa-install-service'
import { IUserStore } from '../../src/services/user-store'
import { createMockFollowPlanStore } from '../helpers/mock-rpc-clients'
import { SETTINGS_ROWS } from '../helpers/settings-rows'

/**
 * Sheet and selector stand-ins. The sheet projects its content, so the name
 * and phone form in it renders; whether it is open is `vm.personalDetailsOpen`.
 */
const HomeAreaSelectorStub = CustomElement.define(
	{
		name: 'home-area-sheet',
		template: '',
		bindables: ['currentCode', 'onHomeSelected'],
	},
	class {
		public open(): void {}
	},
)
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'ariaLabel'],
	},
	class {},
)

/**
 * A stand-in for the UserStore holding one signed-in User. Its
 * `updatePersonalDetails` applies the change the way the real store does:
 * the User the server returns replaces `current`.
 */
function makeUserStore(user: Partial<User> & Pick<User, 'id'>) {
	const store = {
		current: {
			email: 'fan@example.com',
			emailVerified: true,
			preferredLanguage: 'ja',
			...user,
		} as User,
		refresh: vi.fn(async (): Promise<User> => store.current),
		currentHome: null,
		currentLanguage: 'ja',
		get currentDisplayName(): string | null {
			return store.current.displayName ?? null
		},
		updatePersonalDetails: vi.fn(
			async (details: { fullName?: string; phoneNumber?: string }) => {
				store.current = { ...store.current, ...details }
				return store.current
			},
		),
	}
	return store
}

/** A stand-in for the AuthService of a signed-in fan (or of a guest). */
function makeAuth(isAuthenticated = true) {
	return {
		isAuthenticated,
		user: isAuthenticated ? { profile: {} } : null,
		signOut: vi.fn(async () => {}),
	}
}

/**
 * A stand-in for the IdentityVerificationService. By default it is in the state
 * after Settings loaded the fan's verification: unverified and no result unless
 * told otherwise. With `pending`, the verification has not loaded yet, and
 * `get` (called by `loading()`) loads it from `pending`.
 */
function makeIdentityVerifications(
	failure: VerificationFailure | null = null,
	current: IdentityVerification | undefined = undefined,
	pending?: () => Promise<IdentityVerification | undefined>,
) {
	const service = {
		current: pending ? undefined : current,
		loaded: !pending,
		failure,
		takeVerifiedNotice: () => false,
		get: vi.fn(async () => {
			const loaded = pending ? await pending() : current
			service.current = loaded
			service.loaded = true
			return loaded
		}),
	}
	return service
}

/** The server's EmailVerification of the fan, none unless `pending` names one. */
function makeVerification(pending?: string) {
	const of = (email: string) => ({ email, createTime: new Date() })
	return {
		get: vi.fn(async () => (pending ? of(pending) : undefined)),
		create: vi.fn(async () => of('fan@example.com')),
	}
}

async function render(
	store: ReturnType<typeof makeUserStore>,
	auth: ReturnType<typeof makeAuth> = makeAuth(),
	identityVerifications = makeIdentityVerifications(),
	followPlan = createMockFollowPlanStore(),
	analytics = { capture: vi.fn() },
	events = { publish: vi.fn(), subscribe: vi.fn() },
	pwa = { isOfferedInstalling: false, startInstall: vi.fn(async () => {}) },
	verification = makeVerification(),
	releaseVersion?: string,
) {
	const fixture = await createFixture
		.html('<settings-route></settings-route>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(IAuthService, auth),
			Registration.instance(IUserStore, store),
			Registration.instance(IEmailVerificationRpcClient, verification),
			Registration.instance(IFreshSignInService, {
				sessionFor: () => null,
				start: vi.fn(async () => {}),
				discard: vi.fn(),
			}),
			Registration.instance(IPushService, {
				resolvePushState: vi.fn(async () => 'needs-permission'),
			}),
			Registration.instance(
				IIdentityVerificationService,
				identityVerifications,
			),
			Registration.instance(IRouter, { load: vi.fn() }),
			Registration.instance(IFollowPlanStore, followPlan),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IEventAggregator, events),
			Registration.instance(IAudioEngine, { muted: false, volume: 0.5 }),
			Registration.instance(IAppConfig, { vapidPublicKey: '', releaseVersion }),
			Registration.instance(IConsentService, {
				analytics: true,
				sessionReplay: true,
			}),
			Registration.instance(IActionMenuService, { isLeftHanded: false }),
			Registration.instance(IPwaInstallService, pwa),
			HomeAreaSelectorStub,
			BottomSheetStub,
			BusyOnClickCustomAttribute,
			...SETTINGS_ROWS,
			SettingsRoute,
		)
		.build().started

	const host = fixture.appHost
	const vm = CustomElement.for<SettingsRoute>(
		host.querySelector('settings-route') as HTMLElement,
	).viewModel
	const q = <T extends Element>(testId: string) =>
		host.querySelector<T>(`[data-testid="${testId}"]`) as T
	return {
		fixture,
		host,
		vm,
		q,
		analytics,
		events,
		row: () => q<HTMLButtonElement>('settings-personal-details-row'),
		name: q<HTMLInputElement>('settings-full-name'),
		phone: q<HTMLInputElement>('settings-phone-number'),
		save: q<HTMLButtonElement>('settings-personal-details-save'),
		form: q<HTMLFormElement>('settings-personal-details'),
		confirm: q<HTMLDialogElement>('settings-personal-details-confirm'),
		confirmYes: q<HTMLButtonElement>(
			'settings-personal-details-confirm-confirm',
		),
		confirmNo: q<HTMLButtonElement>('settings-personal-details-confirm-cancel'),
	}
}

/** The section titles from top to bottom. */
function sectionTitles(host: HTMLElement): string[] {
	return [...host.querySelectorAll('.settings-section-title')].map(
		(h) => h.textContent?.trim() ?? '',
	)
}

/** Let clicks, async handlers and the re-render settle. */
async function settle(): Promise<void> {
	await new Promise((r) => setTimeout(r, 0))
	await tasksSettled()
}

/** Type into an input the way a fan does, so `value.bind` picks it up. */
function type(input: HTMLInputElement, value: string): void {
	input.value = value
	input.dispatchEvent(new Event('input'))
}

/** Submit the form and let the async save and the re-render settle. */
async function submit(form: HTMLFormElement): Promise<void> {
	form.dispatchEvent(new Event('submit', { cancelable: true }))
	await settle()
}

describe('SettingsRoute name and phone number (fixture)', () => {
	it('@spec components/infrastructure/fan/web/route/settings "Fan changes their phone number"', async () => {
		const store = makeUserStore({
			id: 'user-1',
			fullName: '山田 花子',
			phoneNumber: '+819012345678',
		})
		const r = await render(store)

		// One row shows the saved values, the phone in the domestic form, with
		// the note that they appear on the tickets.
		expect(r.row().textContent).toContain('山田 花子')
		expect(r.row().textContent).toContain('090-1234-5678')
		expect(r.host.textContent).toContain(ja.settings.personalDetails.note)

		r.row().click()
		await settle()
		expect(r.vm.personalDetailsOpen).toBe(true)
		expect(r.name.value).toBe('山田 花子')
		expect(r.phone.value).toBe('090-1234-5678')
		expect(r.save.disabled).toBe(true)

		type(r.phone, '090-9876-5432')
		await tasksSettled()
		expect(r.save.disabled).toBe(false)
		await submit(r.form)
		r.confirmYes.click()
		await settle()

		// Only the changed field is sent, in E.164 form.
		expect(store.updatePersonalDetails).toHaveBeenCalledWith({
			phoneNumber: '+819098765432',
		})
		expect(r.vm.personalDetailsOpen).toBe(false)
		expect(r.row().textContent).toContain('090-9876-5432')

		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Saving asks first"', async () => {
		const store = makeUserStore({
			id: 'user-1',
			fullName: '山田 花子',
			phoneNumber: '+819012345678',
		})
		const r = await render(store)
		r.row().click()
		await settle()

		type(r.name, '山田 花')
		await submit(r.form)

		// A modal dialog with the new name and phone number, on one line, and
		// what the change does; Cancel has focus; nothing is saved yet.
		expect(r.confirm.hasAttribute('open')).toBe(true)
		expect(r.confirm.textContent).toContain(
			ja.settings.personalDetails.confirm.title,
		)
		expect(r.confirm.textContent).toContain('山田 花 / 090-1234-5678')
		expect(r.confirm.textContent).toContain(
			'保有中のチケットの券面もこの名義に変わります',
		)
		expect(document.activeElement).toBe(r.confirmNo)
		expect(store.updatePersonalDetails).not.toHaveBeenCalled()

		await r.fixture.stop(true)
	})

	it.each([
		['Cancel', (r: Awaited<ReturnType<typeof render>>) => r.confirmNo.click()],
		[
			'Escape',
			(r: Awaited<ReturnType<typeof render>>) => {
				// A browser turns Escape into a `close` of the modal dialog.
				r.confirm.removeAttribute('open')
				r.confirm.dispatchEvent(new Event('close'))
			},
		],
	])(
		'@spec components/infrastructure/fan/web/route/settings "Fan cancels the confirmation" (%s)',
		async (_, dismiss) => {
			const store = makeUserStore({ id: 'user-1', fullName: '山田 花子' })
			const r = await render(store)
			r.row().click()
			await settle()

			type(r.name, '鈴木 一郎')
			await submit(r.form)
			dismiss(r)
			await settle()

			expect(store.updatePersonalDetails).not.toHaveBeenCalled()
			expect(r.confirm.hasAttribute('open')).toBe(false)
			// The sheet stays open with what the fan typed.
			expect(r.vm.personalDetailsOpen).toBe(true)
			expect(r.name.value).toBe('鈴木 一郎')

			await r.fixture.stop(true)
		},
	)

	it('opens no confirmation for an unchanged form', async () => {
		const store = makeUserStore({ id: 'user-1', fullName: '山田 花子' })
		const r = await render(store)
		r.row().click()
		await settle()
		await submit(r.form)

		expect(r.confirm.hasAttribute('open')).toBe(false)
		expect(store.updatePersonalDetails).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it('re-seeds the form each time the sheet opens, so a cancelled edit does not come back', async () => {
		const store = makeUserStore({ id: 'user-1', fullName: '山田 花子' })
		const r = await render(store)
		r.row().click()
		await settle()
		type(r.name, '鈴木 一郎')
		// The fan swipes the sheet away.
		r.vm.personalDetailsOpen = false

		r.row().click()
		await settle()
		expect(r.name.value).toBe('山田 花子')
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "No details saved yet"', async () => {
		const store = makeUserStore({ id: 'user-1' })
		const r = await render(store)

		expect(r.row().textContent).toContain(ja.settings.notSet)
		r.row().click()
		await settle()

		expect(r.name.value).toBe('')
		expect(r.phone.value).toBe('')
		expect(r.name.disabled || r.name.readOnly).toBe(false)
		expect(r.phone.disabled || r.phone.readOnly).toBe(false)

		type(r.name, '鈴木 一郎')
		type(r.phone, '080-1111-2222')
		await submit(r.form)
		r.confirmYes.click()
		await settle()

		expect(store.updatePersonalDetails).toHaveBeenCalledWith({
			fullName: '鈴木 一郎',
			phoneNumber: '+818011112222',
		})
		expect(r.row().textContent).toContain('鈴木 一郎')
		expect(r.row().textContent).toContain('080-1111-2222')

		await r.fixture.stop(true)
	})

	it('rejects a phone number in neither form without asking or calling the server', async () => {
		const store = makeUserStore({ id: 'user-1' })
		const r = await render(store)
		r.row().click()
		await settle()

		type(r.phone, '12345')
		await submit(r.form)

		expect(r.confirm.hasAttribute('open')).toBe(false)
		expect(store.updatePersonalDetails).not.toHaveBeenCalled()
		expect(r.phone.getAttribute('aria-invalid')).toBe('true')
		expect(r.host.textContent).toContain(
			ja.settings.personalDetails.phoneInvalid,
		)

		// The error is not told by colour alone: an icon marks it, a screen
		// reader is told when it appears, and the field says it is required.
		const error = r.host.querySelector('#settings-phone-error')
		expect(error?.getAttribute('role')).toBe('alert')
		expect(error?.querySelector('svg-icon[name="warning"]')).not.toBeNull()
		expect(r.phone.getAttribute('aria-required')).toBe('true')
		expect(r.host.querySelector('[data-required]')).not.toBeNull()
		expect(r.host.textContent).toContain(ja.common.requiredNote)

		await r.fixture.stop(true)
	})
})

describe('SettingsRoute Add to home screen row (fixture)', () => {
	const tail = (host: HTMLElement) =>
		host
			.querySelector('[data-testid="settings-add-to-home-screen"]')
			?.closest('ul')

	it('@spec components/infrastructure/fan/web/route/settings "Fan not yet installed"', async () => {
		const pwa = {
			isOfferedInstalling: true,
			startInstall: vi.fn(async () => {}),
		}
		const r = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			makeIdentityVerifications(),
			createMockFollowPlanStore(),
			{ capture: vi.fn() },
			{ publish: vi.fn(), subscribe: vi.fn() },
			pwa,
		)
		const row = r.q<HTMLButtonElement>('settings-add-to-home-screen')

		// First row of 通知とサウンド, ahead of Push Notifications.
		expect(tail(r.host)?.querySelector('li')?.contains(row)).toBe(true)
		expect(row.textContent).toContain('ホーム画面に追加')
		expect(row.textContent).toContain(
			'ワンタップで開けて、新着ライブも届きやすくなるよ',
		)

		row.click()

		expect(pwa.startInstall).toHaveBeenCalledWith('settings')
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "App opened from the home screen"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))

		expect(
			r.host.querySelector('[data-testid="settings-add-to-home-screen"]'),
		).toBeNull()
		await r.fixture.stop(true)
	})
})

describe('SettingsRoute section order (fixture)', () => {
	it('@spec components/infrastructure/fan/web/route/settings "Signed-in fan sees the account first"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		expect(sectionTitles(r.host)).toEqual([
			'アカウント',
			'チケットの名義',
			'通知とサウンド',
			'表示と操作',
			'サービス改善の協力',
			'このアプリについて',
		])
		// About, then the Sign Out group, then the Delete account group.
		const scroll = r.q('settings-scroll')
		const groups = [...scroll.children].map(
			(c) =>
				c.getAttribute('data-testid') ?? c.querySelector('h2')?.textContent,
		)
		expect(groups.slice(-3)).toEqual([
			'このアプリについて',
			'settings-sign-out-group',
			'settings-delete-account-group',
		])
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Guest sees the hero, then the preferences"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }), makeAuth(false))
		const scroll = r.q('settings-scroll')
		expect(
			scroll.firstElementChild?.classList.contains('settings-guest-hero'),
		).toBe(true)
		expect(sectionTitles(r.host)).toEqual([
			'通知とサウンド',
			'表示と操作',
			'サービス改善の協力',
			'このアプリについて',
		])
		// 通知とサウンド holds Sound Effects (and its volume) only.
		const notifications = [...scroll.querySelectorAll('section')].find(
			(sec) => sec.querySelector('h2')?.textContent === '通知とサウンド',
		)
		expect(notifications?.textContent).toContain(ja.settings.soundEffects)
		expect(notifications?.textContent).not.toContain(
			ja.settings.pushNotifications,
		)
		expect(r.q('settings-personal-details-row')).toBeNull()
		expect(r.q('settings-sign-out-group')).toBeNull()
		expect(r.q('settings-delete-account-group')).toBeNull()
		await r.fixture.stop(true)
	})
})

describe('SettingsRoute rows (fixture)', () => {
	it('@spec components/infrastructure/fan/web/route/settings "Consent rows and Passkeys"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		const icons = [
			...r.host.querySelectorAll(
				'svg-icon.settings-icon, svg-icon.list-item-icon',
			),
		].map((i) => (i as HTMLElement & { name?: string }).name)
		expect(icons).toContain('chart')
		expect(icons).toContain('pointer')
		expect(icons).toContain('lock')
		// No two rows share an icon.
		expect(new Set(icons).size).toBe(icons.length)
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "One Privacy Policy link next to the toggles"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		const rows = [
			...r.host.querySelectorAll('.settings-row, .list-item'),
		].filter((row) => row.textContent?.includes(ja.settings.privacyPolicy))
		// The About row is the only Privacy Policy row.
		expect(rows).toEqual([r.q('settings-privacy-policy')])
		const note = r.q('settings-analytics-policy-note')
		expect(note.textContent?.replace(/\s+/g, '')).toBe(
			'データの扱いはプライバシーポリシーで詳しく説明しています。',
		)
		expect(
			r
				.q<HTMLAnchorElement>('settings-analytics-policy-link')
				.getAttribute('href'),
		).toBe('/legal/privacy')
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Contact support"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		const contact = r.q<HTMLAnchorElement>('settings-contact')
		expect(contact.textContent).toContain('お問い合わせ')
		expect(contact.getAttribute('href')).toBe(
			'mailto:support@liverty-music.app',
		)
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Fan verified with My Number Card"', async () => {
		const r = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			makeIdentityVerifications(null, {
				id: 'iv-1',
				userId: 'user-1',
				method: 'jpki',
				providerUserId: 'provider-1',
				dedupeStrength: 'strong',
				status: 'active',
			}),
		)
		expect(r.host.textContent).toContain('1人1アカウントを確実に確認済み')
		expect(r.host.textContent).not.toContain('重複排除')
		await r.fixture.stop(true)
	})
})

describe('Consent wording', () => {
	const descriptions = (locale: Pick<typeof ja, 'settings'>) => [
		locale.settings.analytics.toggleDescription,
		locale.settings.analytics.sessionReplayDescription,
	]

	it('@spec components/infrastructure/fan/web/route/settings "No anonymity claim"', () => {
		for (const text of descriptions(ja)) expect(text).not.toContain('匿名')
		for (const text of descriptions(en)) expect(text).not.toMatch(/anonym/i)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Consent notice makes no anonymity claim"', () => {
		// A signed-in fan's analytics are tied to the account (identify(userId)),
		// so the notice must be true for guests and signed-in fans alike.
		expect(ja.onboarding.consent.intro).not.toContain('匿名')
		expect(en.onboarding.consent.intro).not.toMatch(/anonym/i)
		expect(ja.onboarding.consent.intro).toContain('アカウント')
		expect(en.onboarding.consent.intro).toMatch(/account/i)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Consent notice promises only what the setting does"', () => {
		const notices = {
			ja: ja.onboarding.consent,
			en: en.onboarding.consent,
		}
		expect(notices.ja.intro).toContain(
			'見た画面や操作の記録は、設定からいつでもオフにできます',
		)
		expect(notices.en.intro).toContain(
			'You can turn off the records of the screens you see and what you do on them any time in Settings',
		)
		expect(notices.ja.optOut.label).toContain('画面の記録は')
		expect(notices.en.optOut.label).toMatch(/screen records/i)
		// The toggles it names are the ones Settings shows.
		for (const [notice, words] of [
			[notices.ja, ja.settings.analytics],
			[notices.en, en.settings.analytics],
		] as const) {
			expect(notice.optOut.description).toContain(words.toggleLabel)
			expect(notice.optOut.description).toContain(words.sessionReplayLabel)
		}
	})

	it('@spec components/infrastructure/fan/web/route/settings "Consent notice names the recipient"', () => {
		const { processor: inJapanese } = ja.onboarding.consent
		for (const part of [
			'米国の PostHog, Inc. に分析を委託',
			'EU (ドイツ)',
			'米国などで取り扱われる',
		])
			expect(inJapanese.description).toContain(part)
		const { processor: inEnglish } = en.onboarding.consent
		for (const part of [
			'PostHog, Inc. in the United States',
			'the EU (Germany)',
			'may also be handled in the United States',
		])
			expect(inEnglish.description).toContain(part)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Analytics toggle is labeled by its purpose"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		const section = r.host.querySelector(
			'section[aria-labelledby="analytics-title"]',
		)
		expect(section?.textContent).toContain(ja.settings.analytics.intro)
		expect(section?.textContent).toContain('画面の利用状況を共有する')
		for (const sentence of [
			'どの画面で迷ったか、どこでエラーが起きたかを知って',
			'名前・メールアドレス・電話番号などは送りません。',
			'オフにすると、見た画面や操作の記録を送らなくなります。',
			'アカウントの作成、ログイン、フォロー、購入など、サービスに保存される記録は、オフでも改善のための分析に使います。',
			'エラーの情報もオフでも送りますが、アカウントや直前の操作の情報は付けません。',
		]) {
			expect(section?.textContent).toContain(sentence)
		}
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Session-replay toggle is labeled by its purpose"', async () => {
		const r = await render(makeUserStore({ id: 'user-1' }))
		const section = r.host.querySelector(
			'section[aria-labelledby="analytics-title"]',
		)
		expect(section?.textContent).toContain('画面操作ログを共有する')
		expect(ja.settings.analytics.sessionReplayDescription).toContain(
			'入力内容や画面の文字を伏せて',
		)
		expect(ja.settings.analytics.sessionReplayDescription).toContain(
			'他の設定には影響しません',
		)
		await r.fixture.stop(true)
	})
})

describe('SettingsRoute sign-out confirmation (fixture)', () => {
	const open = async () => {
		const auth = makeAuth()
		const r = await render(makeUserStore({ id: 'user-1' }), auth)
		r.host.querySelector<HTMLButtonElement>('.settings-sign-out')?.click()
		await settle()
		const dialog = r.q<HTMLDialogElement>('settings-sign-out-confirm')
		return { ...r, auth, dialog }
	}

	it('@spec components/infrastructure/fan/web/route/settings "Sign out asks first"', async () => {
		const r = await open()
		expect(r.dialog.hasAttribute('open')).toBe(true)
		expect(r.dialog.textContent).toContain('サインアウトしますか？')
		expect(r.dialog.textContent).toContain(ja.settings.signOutConfirm.body)
		expect(document.activeElement).toBe(r.q('settings-sign-out-confirm-cancel'))
		expect(r.auth.signOut).not.toHaveBeenCalled()
		// Nothing is in progress while the fan decides.
		const button = r.host.querySelector('.settings-sign-out')
		expect(button?.hasAttribute('data-busy')).toBe(false)

		let finish: () => void = () => {}
		r.auth.signOut.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve
				}),
		)
		r.q<HTMLButtonElement>('settings-sign-out-confirm-confirm').click()
		await settle()
		// Busy from the confirmation until the sign-out returns.
		expect(button?.hasAttribute('data-busy')).toBe(true)
		finish()
		await settle()
		expect(r.auth.signOut).toHaveBeenCalledTimes(1)
		await r.fixture.stop(true)
	})

	it.each([
		[
			'Cancel',
			(r: Awaited<ReturnType<typeof open>>) =>
				r.q<HTMLButtonElement>('settings-sign-out-confirm-cancel').click(),
		],
		[
			'Escape',
			(r: Awaited<ReturnType<typeof open>>) => {
				r.dialog.removeAttribute('open')
				r.dialog.dispatchEvent(new Event('close'))
			},
		],
	])(
		'@spec components/infrastructure/fan/web/route/settings "Sign out cancelled" (%s)',
		async (_, dismiss) => {
			const r = await open()
			dismiss(r)
			await settle()
			expect(r.dialog.hasAttribute('open')).toBe(false)
			expect(r.auth.signOut).not.toHaveBeenCalled()
			await r.fixture.stop(true)
		},
	)
})

describe('SettingsRoute email row (fixture)', () => {
	const badge = (host: HTMLElement) =>
		host.querySelector<HTMLOutputElement>('#email-verification-status')
	const action = (host: HTMLElement) =>
		badge(host)?.parentElement?.querySelector('button')
	const address = (host: HTMLElement) =>
		host.querySelector('#account-email')?.textContent?.trim()

	/** The User as another device leaves it: read on the next refresh. */
	const changesOnRead = (
		store: ReturnType<typeof makeUserStore>,
		change: Partial<User>,
	) => {
		store.refresh.mockImplementation(async () => {
			store.current = { ...store.current, ...change }
			return store.current
		})
	}

	const returnToTab = async () => {
		document.dispatchEvent(new Event('visibilitychange'))
		await settle()
	}

	it('@spec components/infrastructure/fan/web/route/settings "Verified on another device"', async () => {
		// Signed in on the laptop before verifying, so Settings opens unverified.
		const store = makeUserStore({ id: 'user-1', emailVerified: false })
		const { fixture, host } = await render(store)
		expect(badge(host)?.textContent?.trim()).toBe('未確認')

		// The phone verifies; returning to the tab reads the current state.
		changesOnRead(store, { emailVerified: true })
		await returnToTab()

		expect(badge(host)?.textContent?.trim()).toBe('確認済み')
		expect(action(host)?.textContent?.trim()).toBe('変更')
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Not yet verified"', async () => {
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1', emailVerified: false }),
		)

		expect(address(host)).toBe('fan@example.com')
		expect(badge(host)?.textContent?.trim()).toBe('未確認')
		expect(action(host)?.textContent?.trim()).toBe('確認する')
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "State cannot be read"', async () => {
		const store = makeUserStore({ id: 'user-1' })
		const { fixture, host } = await render(store)
		store.refresh.mockRejectedValue(
			new ConnectError('unavailable', Code.Unavailable),
		)

		await returnToTab()

		expect(store.refresh).toHaveBeenCalled()
		expect(badge(host)?.textContent?.trim()).toBe('確認済み')
		await fixture.stop(true)
	})

	const sheetView = (host: HTMLElement) =>
		host
			.querySelector('[data-testid="email-verification-sheet"]')
			?.getAttribute('data-view')

	async function renderWith(
		store: ReturnType<typeof makeUserStore>,
		verification = makeVerification(),
	) {
		const page = await render(
			store,
			makeAuth(),
			makeIdentityVerifications(),
			createMockFollowPlanStore(),
			{ capture: vi.fn() },
			{ publish: vi.fn(), subscribe: vi.fn() },
			{ isOfferedInstalling: false, startInstall: vi.fn(async () => {}) },
			verification,
		)
		return { ...page, verification }
	}

	it('@spec components/infrastructure/fan/web/route/settings "Not verified"', async () => {
		const { fixture, host, verification } = await renderWith(
			makeUserStore({ id: 'user-1', emailVerified: false }),
		)

		action(host)?.click()
		await settle()

		expect(sheetView(host)).toBe('code')
		expect(verification.create).toHaveBeenCalledOnce()
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Verified"', async () => {
		const { fixture, host, verification } = await renderWith(
			makeUserStore({ id: 'user-1', emailVerified: true }),
		)

		action(host)?.click()
		await settle()

		expect(sheetView(host)).toBe('address')
		expect(verification.create).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Change already asked for"', async () => {
		const { fixture, host, verification } = await renderWith(
			makeUserStore({ id: 'user-1', emailVerified: true }),
			makeVerification('new@example.com'),
		)

		action(host)?.click()
		await settle()

		expect(sheetView(host)).toBe('code')
		expect(host.textContent).toContain('new@example.com')
		expect(verification.create).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/global/email-verification-sheet "Back in Settings"', async () => {
		saveEmailVerificationResume({ email: 'new@example.com' })

		const { fixture, host } = await renderWith(
			makeUserStore({ id: 'user-1', emailVerified: true }),
		)
		await settle()

		expect(sheetView(host)).toBe('address')
		expect(
			host.querySelector<HTMLInputElement>(
				'[data-testid="email-verification-address"]',
			)?.value,
		).toBe('new@example.com')
		expect(loadEmailVerificationResume()).toBeNull()
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Changed"', async () => {
		const store = makeUserStore({ id: 'user-1' })
		const { fixture, host } = await render(store)

		// The sheet confirms the new address: the store holds the returned User.
		store.current = {
			...store.current,
			email: 'new@example.com',
			emailVerified: true,
		}
		await settle()

		expect(address(host)).toBe('new@example.com')
		expect(badge(host)?.textContent?.trim()).toBe('確認済み')
		await fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Badge turns verified"', async () => {
		const store = makeUserStore({ id: 'user-1', emailVerified: false })
		const { fixture, host } = await render(store)
		const output = badge(host)
		const focused = document.activeElement

		changesOnRead(store, { emailVerified: true })
		await returnToTab()

		// The same polite live region, so the change is read out in place.
		expect(badge(host)).toBe(output)
		expect(output?.getAttribute('aria-live')).toBe('polite')
		expect(output?.textContent?.trim()).toBe('確認済み')
		expect(document.activeElement).toBe(focused)
		await fixture.stop(true)
	})
})

describe('SettingsRoute Passkeys row (fixture)', () => {
	it('shows a Passkeys row in ACCOUNT that opens passkey management', async () => {
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1', fullName: '', phoneNumber: '' }),
		)
		const row = host.querySelector<HTMLButtonElement>(
			'[data-testid="settings-passkeys"]',
		)
		expect(row?.textContent).toContain(ja.settings.passkeys)
		row?.click()
		await tasksSettled()
		expect(fixture.container.get(IRouter).load).toHaveBeenCalledWith(
			'/settings/passkeys',
		)
	})
})

describe('SettingsRoute Plan and 特商法 rows (fixture)', () => {
	it('@spec components/infrastructure/fan/web/route/settings "HALL fan"', async () => {
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1', fullName: '', phoneNumber: '' }),
			makeAuth(),
			makeIdentityVerifications(),
			createMockFollowPlanStore({ tier: 'hall' }),
		)
		const account = [...host.querySelectorAll('section')].find(
			(sec) => sec.querySelector('h2')?.textContent === ja.settings.account,
		)
		const row = account?.querySelector<HTMLButtonElement>(
			'[data-testid="settings-plan"]',
		)
		expect(row?.textContent).toContain('プラン')
		expect(row?.textContent).toContain('HALL')
		// @spec components/infrastructure/fan/web/global/ui-primitives "A setting's current state"
		// The state is the supporting line under the label, never a trailing value.
		expect(row?.querySelector('.list-item-supporting')?.textContent).toBe(
			'HALL',
		)
		expect(row?.querySelector('.list-item-value')).toBeNull()
		row?.click()
		await tasksSettled()
		expect(fixture.container.get(IRouter).load).toHaveBeenCalledWith(
			'/settings/plan',
		)
	})

	it('shows a guest no Plan row', async () => {
		const { host } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(false),
		)
		expect(host.querySelector('[data-testid="settings-plan"]')).toBeNull()
	})

	it('@spec components/infrastructure/fan/web/route/settings "Fan opens the disclosure"', async () => {
		for (const signedIn of [true, false]) {
			const { fixture, host } = await render(
				makeUserStore({ id: 'user-1' }),
				makeAuth(signedIn),
			)
			const about = [...host.querySelectorAll('section')].find(
				(sec) => sec.querySelector('h2')?.textContent === ja.settings.about,
			)
			const row = about?.querySelector<HTMLButtonElement>(
				'[data-testid="settings-commercial-transactions"]',
			)
			expect(row?.textContent).toContain('特定商取引法に基づく表記')
			row?.click()
			await tasksSettled()
			expect(fixture.container.get(IRouter).load).toHaveBeenCalledWith(
				'/legal/commercial-transactions',
			)
			await fixture.stop(true)
		}
	})
})

describe('SettingsRoute Sign Out group (fixture)', () => {
	it('puts Sign Out in its own group below About, at least 24px from its last row', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Sign out apart from account rows"
		const { host } = await render(
			makeUserStore({ id: 'user-1', fullName: '', phoneNumber: '' }),
		)
		const signOut = host.querySelector('.settings-sign-out')
		const aboutSection = [...host.querySelectorAll('section')].find(
			(sec) => sec.querySelector('h2')?.textContent === ja.settings.about,
		)
		const signOutSection = signOut?.closest('section')

		// Sign Out is not in About's card.
		expect(signOutSection).not.toBe(aboutSection)
		expect(aboutSection?.contains(signOut ?? null)).toBe(false)
		// The Sign Out group follows About directly in the scroll stack.
		expect(aboutSection?.nextElementSibling).toBe(signOutSection)
		expect(signOutSection?.parentElement?.classList.contains('stack')).toBe(
			true,
		)

		// The stack's gap is --space-m, 24px, and Settings does not narrow it.
		const { default: compositions } =
			await import('../../shared/styles/compositions.css?raw')
		const { default: tokens } = await import('../../src/styles/tokens.css?raw')
		const { default: settingsCss } =
			await import('../../src/routes/settings/settings-route.css?raw')
		expect(compositions).toContain('gap: var(--stack-gap, var(--space-m))')
		expect(tokens).toMatch(/--space-m:\s*24px;/)
		const scrollRule = settingsCss.slice(
			settingsCss.indexOf('.settings-scroll {'),
		)
		expect(scrollRule.slice(0, scrollRule.indexOf('}'))).not.toContain(
			'--stack-gap',
		)
	})
})

describe('SettingsRoute Delete account group (fixture)', () => {
	it('shows Delete account in its own group below Sign Out, at least 24px apart, opening the withdrawal screen', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Signed-in fan"
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1', fullName: '', phoneNumber: '' }),
		)
		const row = host.querySelector<HTMLButtonElement>(
			'[data-testid="settings-delete-account"]',
		)
		expect(row?.textContent).toContain(ja.settings.deleteAccount)

		const signOutSection = host
			.querySelector('.settings-sign-out')
			?.closest('section')
		const deleteSection = row?.closest('section')
		// A group of its own, directly below Sign Out in the scroll stack,
		// whose gap is at least 24px (asserted for Sign Out above).
		expect(deleteSection).not.toBe(signOutSection)
		expect(signOutSection?.contains(row ?? null)).toBe(false)
		expect(signOutSection?.nextElementSibling).toBe(deleteSection)
		expect(deleteSection?.parentElement?.classList.contains('stack')).toBe(true)

		row?.click()
		await tasksSettled()
		expect(fixture.container.get(IRouter).load).toHaveBeenCalledWith(
			'/settings/delete-account',
		)
	})
})

describe('SettingsRoute identity verification result (fixture)', () => {
	const ACTIVE_IDENTITY_VERIFICATION: IdentityVerification = {
		id: 'iv-1',
		userId: 'user-1',
		method: 'jpki',
		providerUserId: 'provider-1',
		dedupeStrength: 'strong',
		status: 'active',
	}
	const row = (host: HTMLElement) =>
		host.querySelector('[data-testid="identity-verification-failure"]')
	const verifyButton = (host: HTMLElement) =>
		[...host.querySelectorAll('button')].find(
			(b) =>
				b.textContent?.trim() === ja.settings.identityVerification.verifyCta,
		)

	it('shows the reason next to 本人確認する, which it describes', async () => {
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			makeIdentityVerifications('notCompleted'),
		)

		expect(row(host)?.textContent).toContain(
			ja.identityVerificationCallback.error.notCompleted,
		)
		expect(row(host)?.querySelector('a')).toBeNull()
		expect(verifyButton(host)?.getAttribute('aria-describedby')).toBe(
			'identity-verification-failure',
		)

		await fixture.stop(true)
	})

	it('shows the support contact instead of 本人確認する for a card used by another account', async () => {
		const { fixture, host } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			makeIdentityVerifications('alreadyVerified'),
		)

		expect(row(host)?.textContent).toContain(
			ja.identityVerificationCallback.error.alreadyVerified,
		)
		expect(row(host)?.querySelector('a')?.getAttribute('href')).toBe(
			'mailto:support@liverty-music.app',
		)
		expect(verifyButton(host)).toBeUndefined()

		await fixture.stop(true)
	})

	// liverty-music/frontend#1078: a verified fan who reopens the callback
	// address arrives with "no verification on this device" handed over.
	// Settings must not show that reason or 本人確認する while it still loads
	// the fan's verification, nor when the load fails.
	// @spec components/infrastructure/fan/web/route/settings "Verified fan on a slow connection"
	it('shows no reason and no 本人確認する until the verification has loaded', async () => {
		let answer: (iv: IdentityVerification) => void = () => {}
		const identityVerifications = makeIdentityVerifications(
			'sessionMismatch',
			undefined,
			() =>
				new Promise((resolve) => {
					answer = resolve
				}),
		)
		const { fixture, host, vm } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			identityVerifications,
		)
		vm.loading()
		await tasksSettled()

		expect(row(host)).toBeNull()
		expect(verifyButton(host)).toBeUndefined()

		answer(ACTIVE_IDENTITY_VERIFICATION)
		await vi.waitFor(() => expect(identityVerifications.loaded).toBe(true))
		await tasksSettled()

		expect(row(host)).toBeNull()
		expect(verifyButton(host)).toBeUndefined()
		expect(host.textContent).toContain(
			ja.settings.identityVerification.verified,
		)

		await fixture.stop(true)
	})

	// liverty-music/frontend#1083: a failed load is an unknown status, not
	// 未確認. The row says so and offers a reload that calls Get again.
	// @spec components/infrastructure/fan/web/route/settings "Verification cannot be loaded"
	it('says the status could not be loaded and reloads it, instead of claiming 未確認', async () => {
		const pending = vi
			.fn<() => Promise<IdentityVerification | undefined>>()
			.mockRejectedValueOnce(new ConnectError('unavailable', Code.Unavailable))
			.mockResolvedValueOnce(undefined)
		const identityVerifications = makeIdentityVerifications(
			'sessionMismatch',
			undefined,
			pending,
		)
		const { fixture, host, vm } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			identityVerifications,
		)
		vm.loading()
		await vi.waitFor(() =>
			expect(identityVerifications.get).toHaveBeenCalledOnce(),
		)
		await tasksSettled()

		const badge = host.querySelector('#identity-verification-status')
		expect(badge?.textContent?.trim()).toBe(
			ja.settings.identityVerification.loadFailed,
		)
		expect(row(host)).toBeNull()
		expect(verifyButton(host)).toBeUndefined()
		const reload = [...host.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === ja.settings.identityVerification.reload,
		)
		expect(reload).toBeDefined()

		// @spec components/infrastructure/fan/web/route/settings "Verification loads on reload"
		reload?.click()
		await vi.waitFor(() => expect(identityVerifications.loaded).toBe(true))
		await tasksSettled()

		expect(identityVerifications.get).toHaveBeenCalledTimes(2)
		expect(badge?.textContent?.trim()).toBe(
			ja.settings.identityVerification.unverified,
		)
		expect(row(host)?.textContent).toContain(
			ja.identityVerificationCallback.error.sessionMismatch,
		)
		expect(verifyButton(host)).toBeDefined()

		await fixture.stop(true)
	})

	it('shows the reason and 本人確認する once the verification loads as unverified', async () => {
		const identityVerifications = makeIdentityVerifications(
			'sessionMismatch',
			undefined,
			async () => undefined,
		)
		const { fixture, host, vm } = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(),
			identityVerifications,
		)
		vm.loading()
		await vi.waitFor(() => expect(identityVerifications.loaded).toBe(true))
		await tasksSettled()

		expect(row(host)?.textContent).toContain(
			ja.identityVerificationCallback.error.sessionMismatch,
		)
		expect(verifyButton(host)).toBeDefined()

		await fixture.stop(true)
	})

	it('shows no reason when there is none', async () => {
		const { fixture, host } = await render(makeUserStore({ id: 'user-1' }))

		expect(row(host)).toBeNull()
		expect(verifyButton(host)?.hasAttribute('aria-describedby')).toBe(false)

		await fixture.stop(true)
	})
})

describe('SettingsRoute tell a friend (fixture)', () => {
	const ADDRESS = `${window.location.origin}/welcome?utm_source=share&utm_medium=fan&utm_campaign=app`

	afterEach(() => {
		Reflect.deleteProperty(navigator, 'share')
		Reflect.deleteProperty(navigator, 'clipboard')
	})

	async function tap(isAuthenticated = true) {
		const r = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(isAuthenticated),
		)
		const row = r.q<HTMLButtonElement>('settings-tell-friend')
		expect(row.textContent).toContain('友達に教える')
		row.click()
		await settle()
		return r
	}

	it.each([
		['signed-in fan', true],
		['guest', false],
	])(
		'@spec components/infrastructure/fan/web/route/settings "Share the app from Settings" (%s)',
		async (_, isAuthenticated) => {
			const share = vi.fn().mockResolvedValue(undefined)
			Object.assign(navigator, { share })

			const r = await tap(isAuthenticated)

			// @spec stories/recommend-liverty-music-to-a-friend "Each share names what was shared"
			expect(share).toHaveBeenCalledWith({
				title: 'Liverty Music',
				text: ja.settings.tellFriend.text,
				url: ADDRESS,
			})
			expect(r.analytics.capture.mock.calls).toEqual([
				['app.shared', { outcome: 'completed' }],
			])
			await r.fixture.stop(true)
		},
	)

	it('reports a share sheet the fan closed as cancelled, without an error', async () => {
		const abort = new DOMException('closed', 'AbortError')
		Object.assign(navigator, { share: vi.fn().mockRejectedValue(abort) })

		const r = await tap()

		expect(r.analytics.capture.mock.calls).toEqual([
			['app.shared', { outcome: 'cancelled' }],
		])
		expect(r.events.publish).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Browser without a share sheet"', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined)
		Object.assign(navigator, { clipboard: { writeText } })

		const r = await tap()

		expect(writeText).toHaveBeenCalledWith(ADDRESS)
		expect(r.events.publish).toHaveBeenCalledOnce()
		expect(r.events.publish.mock.calls[0][0].message).toBe(
			'リンクをコピーしました',
		)
		expect(r.analytics.capture.mock.calls).toEqual([
			['app.shared', { outcome: 'copied' }],
		])
		await r.fixture.stop(true)
	})

	it('@spec components/infrastructure/fan/web/route/settings "Copying fails"', async () => {
		Object.assign(navigator, {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
		})

		const r = await tap()

		expect(r.events.publish.mock.calls[0][0].message).toBe(
			ja.settings.tellFriend.failed,
		)
		expect(r.analytics.capture.mock.calls).toEqual([
			['app.shared', { outcome: 'failed' }],
		])
		await r.fixture.stop(true)
	})
})

describe('SettingsRoute display name row (fixture)', () => {
	const SPEC = 'components/infrastructure/fan/web/route/settings'
	const nameRow = (host: HTMLElement) =>
		host.querySelector<HTMLElement>('[data-testid="settings-display-name"]')

	it(`@spec ${SPEC} "Fan with both names"`, async () => {
		const r = await render(
			makeUserStore({
				id: 'user-1',
				displayName: 'りん',
				fullName: '山田 花子',
			} as User),
		)

		expect(nameRow(r.host)?.textContent).toContain('りん')
		expect(nameRow(r.host)?.textContent).not.toContain('山田')
		expect(r.row().textContent).toContain('山田 花子')
		const account = nameRow(r.host)?.closest('ul')
		expect(account?.querySelector('[data-testid]')).toBe(nameRow(r.host))

		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Not set"`, async () => {
		const r = await render(makeUserStore({ id: 'user-1' } as User))

		expect(nameRow(r.host)?.textContent).toContain(ja.settings.notSet)

		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Guest"`, async () => {
		const r = await render(
			makeUserStore({ id: 'user-1' } as User),
			makeAuth(false),
		)

		expect(nameRow(r.host)).toBeNull()

		await r.fixture.stop(true)
	})
})

describe('SettingsRoute version row (fixture)', () => {
	const SPEC = 'components/infrastructure/fan/web/route/settings'

	afterEach(() => {
		Reflect.deleteProperty(navigator, 'clipboard')
	})

	async function renderRelease(release?: string, isAuthenticated = true) {
		const r = await render(
			makeUserStore({ id: 'user-1' }),
			makeAuth(isAuthenticated),
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			release,
		)
		const about = [...r.host.querySelectorAll('section')].find((section) =>
			section.textContent?.includes(ja.settings.about),
		)
		const row = [
			...(about?.querySelectorAll<HTMLElement>('button') ?? []),
		].find((b) => b.textContent?.includes('バージョン'))
		if (!row) throw new Error('no version row in the About section')
		return { ...r, versionRow: row }
	}

	it.each([
		['guest', false],
		['signed-in fan', true],
	])(`@spec ${SPEC} "Release shown" (%s)`, async (_, isAuthenticated) => {
		const r = await renderRelease('v1.219.0', isAuthenticated)

		expect(r.versionRow.textContent).toContain('v1.219.0')

		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Release copied"`, async () => {
		const writeText = vi.fn().mockResolvedValue(undefined)
		Object.assign(navigator, { clipboard: { writeText } })
		const r = await renderRelease('v1.219.0')

		r.versionRow.click()
		await settle()

		expect(writeText).toHaveBeenCalledExactlyOnceWith('v1.219.0')
		expect(r.events.publish).toHaveBeenCalledOnce()
		expect(r.events.publish.mock.calls[0][0].message).toBe(
			ja.settings.copyVersionSuccess,
		)

		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Local build"`, async () => {
		const r = await renderRelease()

		expect(r.versionRow.textContent).toContain('—')

		await r.fixture.stop(true)
	})
})
