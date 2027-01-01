import { EventAggregator, type IContainer } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { StorageKeys } from '../constants/storage-keys'

// ── Mocks ──────────────────────────────────────────────────────────────────

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		ILogger: { friendlyName: 'ILogger' },
		IEventAggregator: { friendlyName: 'IEventAggregator' },
	}
})
vi.mock('@aurelia/i18n', () => ({ I18N: { friendlyName: 'I18N' } }))
vi.mock('../adapter/storage/local-storage', () => ({
	ILocalStorage: { friendlyName: 'ILocalStorage' },
}))
vi.mock('./user-store', () => ({
	IUserStore: { friendlyName: 'IUserStore' },
}))
vi.mock('./push-service', () => ({
	IPushService: { friendlyName: 'IPushService' },
}))
vi.mock('./onboarding-service', () => ({
	IOnboardingService: { friendlyName: 'IOnboardingService' },
}))
vi.mock('../lib/analytics/analytics-service', () => ({
	IAnalyticsService: { friendlyName: 'IAnalyticsService' },
	Events: { AccountLoadFailed: 'account.load_failed' },
}))

import { followAccountLoad } from './account-first-load'
import { AccountLoadFailed } from './events/account-load-failed'
import { GuestMigrationRequested } from './events/guest-migration-requested'
import { UserLoaded } from './events/user-loaded'

const analytics = { identify: vi.fn(), capture: vi.fn() }
const userStore = {
	current: undefined as { preferredLanguage?: string } | undefined,
}
const i18nState = { locale: 'en' }
const i18n = {
	getLocale: () => i18nState.locale,
	setLocale: vi.fn(async (lang: string) => {
		i18nState.locale = lang
	}),
}
const onboarding = { finish: vi.fn() }
const auth = { signedInThisLoad: true }
const push = { resolvePushState: vi.fn(async () => 'enabled') }
const saved = new Map<string, string>()

function start(): EventAggregator {
	const ea = new EventAggregator()
	const services: Record<string, unknown> = {
		IEventAggregator: ea,
		ILogger: { scopeTo: () => ({ warn: vi.fn() }) },
		IAnalyticsService: analytics,
		IUserStore: userStore,
		I18N: i18n,
		IOnboardingService: onboarding,
		IAuthService: auth,
		IPushService: push,
		ILocalStorage: {
			setItem: (k: string, v: string) => saved.set(k, v),
		},
	}
	followAccountLoad({
		get: (token: { friendlyName: string }) => services[token.friendlyName],
	} as unknown as IContainer)
	return ea
}

async function loadUser(preferredLanguage: string): Promise<void> {
	userStore.current = { preferredLanguage }
	const ea = start()
	const loaded = new UserLoaded('user-1')
	ea.publish(loaded)
	await loaded.settled()
}

describe('followAccountLoad', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		saved.clear()
		i18nState.locale = 'en'
		saved.set(StorageKeys.language, 'en')
		auth.signedInThisLoad = true
	})

	it('identifies the fan, asks for the merge, ends onboarding and brings push back', async () => {
		userStore.current = { preferredLanguage: 'en' }
		const ea = start()
		const merges: GuestMigrationRequested[] = []
		ea.subscribe(GuestMigrationRequested, (e: GuestMigrationRequested) => {
			merges.push(e)
		})

		ea.publish(new UserLoaded('user-1'))

		expect(analytics.identify).toHaveBeenCalledExactlyOnceWith('user-1')
		expect(merges.map((e) => e.userId)).toEqual(['user-1'])
		expect(onboarding.finish).toHaveBeenCalledOnce()
		expect(push.resolvePushState).toHaveBeenCalledExactlyOnceWith(true)
	})

	it('leaves onboarding as it is at a start with a kept session', () => {
		auth.signedInThisLoad = false
		const ea = start()

		ea.publish(new UserLoaded('user-1'))

		expect(onboarding.finish).not.toHaveBeenCalled()
		expect(analytics.identify).toHaveBeenCalledExactlyOnceWith('user-1')
	})

	// @spec components/infrastructure/fan/web/global/i18n "i18n locale aligns with backend value on every authenticated render"
	// @spec components/infrastructure/fan/web/global/i18n "Saved language differs from the account's language"
	// @spec components/infrastructure/fan/web/global/i18n "Account language used as is"
	// @spec stories/restore-session-on-cold-start "Account language kept on a device in another language"
	it("applies the account's language and saves it", async () => {
		await loadUser('ja')

		expect(i18n.setLocale).toHaveBeenCalledExactlyOnceWith('ja')
		expect(saved.get(StorageKeys.language)).toBe('ja')
	})

	it('does not set the locale it already shows', async () => {
		await loadUser('en')

		expect(i18n.setLocale).not.toHaveBeenCalled()
		expect(saved.get(StorageKeys.language)).toBe('en')
	})

	it('keeps the saved language for an unsupported one', async () => {
		await loadUser('fr')

		expect(i18n.setLocale).not.toHaveBeenCalled()
		expect(saved.get(StorageKeys.language)).toBe('en')
	})

	// @spec components/infrastructure/fan/web/global/i18n "Sign-out after a reload keeps the language"
	it('keeps the saved language for a later sign-out', async () => {
		i18nState.locale = 'ja'
		saved.set(StorageKeys.language, 'ja')

		await loadUser('ja')

		expect(saved.get(StorageKeys.language)).toBe('ja')
	})

	it('reports a failed load with its kind and moment', () => {
		start().publish(new AccountLoadFailed('unavailable', 'sign_in'))

		expect(analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'account.load_failed',
			{ error_kind: 'unavailable', during: 'sign_in' },
		)
	})
})
