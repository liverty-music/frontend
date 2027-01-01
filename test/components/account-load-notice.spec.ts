import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import { IUserRpcClient } from '../../src/adapter/rpc/client/user-client'
import { AccountLoadNotice } from '../../src/components/account-load-notice/account-load-notice'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import ja from '../../src/locales/ja/translation.json'
import { followAccountLoad } from '../../src/services/account-first-load'
import { IAuthService } from '../../src/services/auth-service'
import { GuestMigrationRequested } from '../../src/services/events/guest-migration-requested'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { IPushService } from '../../src/services/push-service'
import { IUserStore } from '../../src/services/user-store'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockAuth } from '../helpers/mock-auth'

const NOTICE = 'components/infrastructure/fan/web/global/account-load-notice'
const USER = { id: 'u1', email: 'fan@example.com', preferredLanguage: 'ja' }

const unavailable = () => new ConnectError('down', Code.Unavailable)

/** A signed-in fan who has no User yet, and the notice of the app shell. */
async function render() {
	const rpc = {
		get: vi.fn().mockRejectedValue(new ConnectError('none', Code.NotFound)),
		create: vi.fn().mockResolvedValue(USER),
	}
	const router = { load: vi.fn(async () => true) }
	const analytics = createMockAnalytics()
	const auth = createMockAuth({
		isAuthenticated: true,
		user: { profile: { email: USER.email, sub: 'sub-1' } } as never,
	})
	const fixture = await createFixture(
		'<account-load-notice></account-load-notice>',
		class Host {},
		[
			I18nConfiguration.customize((o) => {
				o.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
				}
			}),
			AccountLoadNotice,
			BusyOnClickCustomAttribute,
			Registration.instance(IAuthService, auth),
			Registration.instance(IRouter, router as never),
			Registration.instance(IUserRpcClient, rpc as never),
			Registration.instance(IEmailVerificationRpcClient, {} as never),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IOnboardingService, { finish: vi.fn() } as never),
			Registration.instance(IPushService, {
				resolvePushState: vi.fn(async () => 'off'),
			} as never),
		],
	).started
	const container = fixture.container
	followAccountLoad(container)
	const merges: string[] = []
	container
		.get(IEventAggregator)
		.subscribe(GuestMigrationRequested, (e: GuestMigrationRequested) => {
			merges.push(e.userId)
		})
	const users = container.get(IUserStore)
	const find = (testId: string) =>
		fixture.appHost.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
	const settle = async () => {
		await new Promise((done) => setTimeout(done))
		await tasksSettled()
	}
	return {
		fixture,
		rpc,
		auth,
		analytics,
		users,
		merges,
		router,
		find,
		settle,
		/** The load that follows hosted login, or a start. */
		async load(): Promise<void> {
			await users.ensureLoaded('ja').catch(() => undefined)
			await settle()
		},
		async tryAgain(): Promise<void> {
			find('account-load-retry')?.click()
			await settle()
		},
	}
}

describe('AccountLoadNotice', () => {
	beforeEach(() => localStorage.clear())
	afterEach(() => localStorage.clear())

	it(`@spec ${NOTICE} "Server unreachable after sign-up"`, async () => {
		const app = await render()
		app.rpc.create.mockRejectedValue(unavailable())

		await app.load()

		const notice = app.find('account-load-notice')
		expect(notice?.textContent).toContain('アカウントを読み込めませんでした')
		expect(notice?.textContent).toContain(
			'この端末に保存した内容は失われていません。',
		)
		expect(app.find('account-load-retry')).not.toBeNull()
		await app.fixture.stop(true)
	})

	it(`@spec ${NOTICE} "Trying again works"`, async () => {
		const app = await render()
		app.rpc.create.mockRejectedValueOnce(unavailable())
		await app.load()
		expect(app.merges).toEqual([])

		await app.tryAgain()

		expect(app.find('account-load-notice')).toBeNull()
		// The first load of the User starts the merge.
		expect(app.merges).toEqual(['u1'])
		// The screen failed without the account, so it is opened again.
		expect(app.router.load).toHaveBeenCalledExactlyOnceWith(
			expect.any(String),
			{ transitionPlan: 'replace', historyStrategy: 'replace' },
		)
		await app.fixture.stop(true)
	})

	it(`@spec ${NOTICE} "Offline fan with a loaded account"`, async () => {
		const app = await render()
		await app.load()

		app.rpc.get.mockRejectedValue(unavailable())
		await app.users.refresh().catch(() => undefined)
		await app.users.ensureLoaded('ja')
		await app.settle()

		expect(app.find('account-load-notice')).toBeNull()
		await app.fixture.stop(true)
	})

	it.each([Code.AlreadyExists, Code.FailedPrecondition])(
		`@spec ${NOTICE} "Address of another account" (code %s)`,
		async (code) => {
			const app = await render()
			app.rpc.create.mockRejectedValue(new ConnectError('taken', code))

			await app.load()

			const text = app.find('account-load-notice')?.textContent
			expect(text).toContain('このアカウントは利用できません')
			// A sign-out removes the home area and the display name, so the notice
			// promises only what stays.
			expect(text).toContain(
				'フォローしたアーティストは、サインアウトしてもこの端末に残ります。',
			)
			expect(text).not.toContain('この端末に保存した内容は失われていません。')
			expect(app.find('account-load-retry')).toBeNull()
			expect(app.find('account-load-support')?.getAttribute('href')).toMatch(
				/^mailto:/,
			)
			app.find('account-load-sign-out')?.click()
			await app.settle()
			expect(app.auth.signOut).toHaveBeenCalledOnce()
			await app.fixture.stop(true)
		},
	)

	it(`@spec ${NOTICE} "Three failed tries"`, async () => {
		const app = await render()
		app.rpc.create.mockRejectedValue(unavailable())
		await app.load()

		await app.tryAgain()
		await app.tryAgain()
		await app.tryAgain()

		expect(app.rpc.create).toHaveBeenCalledTimes(4)
		expect(app.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'account.load_failed',
			{ error_kind: 'unavailable', during: 'start' },
		)
		await app.fixture.stop(true)
	})
})
