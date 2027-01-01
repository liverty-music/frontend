import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { IConcertRpcClient } from '../../src/adapter/rpc/client/concert-client'
import { IIdentityVerificationRpcClient } from '../../src/adapter/rpc/client/identity-verification-client'
import { ITicketJourneyRpcClient } from '../../src/adapter/rpc/client/ticket-journey-client'
import { IUserRpcClient } from '../../src/adapter/rpc/client/user-client'
import { IAppConfig } from '../../src/config/app-config'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { IdentityVerification } from '../../src/entities/identity-verification'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IConsentService } from '../../src/lib/consent/consent-service'
import ja from '../../src/locales/ja/translation.json'
import { SettingsRoute } from '../../src/routes/settings/settings-route'
import { IActionMenuService } from '../../src/services/action-menu-service'
import { IAudioEngine } from '../../src/services/audio-engine'
import { IAuthService } from '../../src/services/auth-service'
import { IConcertStore } from '../../src/services/concert-store'
import { SignedOut } from '../../src/services/events/signed-out'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IIdentityVerificationService } from '../../src/services/identity-verification-service'
import { IPushService } from '../../src/services/push-service'
import { ITicketJourneyStore } from '../../src/services/ticket-journey-store'
import { IUserStore } from '../../src/services/user-store'
import { emailVerificationSheetFakes } from '../helpers/email-verification-fakes'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockFollowPlanStore } from '../helpers/mock-rpc-clients'
import { SETTINGS_ROWS } from '../helpers/settings-rows'

import settingsRowsCss from '../../src/routes/settings/settings-route-rows.css?raw'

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
	{ name: 'bottom-sheet', template: '', bindables: ['open', 'ariaLabel'] },
	class {},
)

const activeIdentityVerification: IdentityVerification = {
	id: 'iv-1',
	userId: 'user-a',
	method: 'jpki',
	providerUserId: 'provider-a',
	dedupeStrength: 'strong',
	status: 'active',
}

/**
 * The fan signs out from the settings screen. The stores are the real ones,
 * on the RPC clients' doubles; AuthService is a double whose `signOut`
 * publishes `SignedOut` before leaving, as the real one does (covered in
 * test/auth-service.spec.ts).
 */
describe('Sign-out from the settings screen (fixture)', () => {
	it('clears every per-account store, so nothing of the account stays on the device', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Sign out action"
		// The session end and the return to the Landing Page are AuthService's
		// (test/auth-service.spec.ts, "signOut ends the session ...").
		const userRpc = {
			get: vi.fn(async () => ({
				id: 'user-a',
				preferredLanguage: 'ja',
				fullName: '山田 花子',
				phoneNumber: '+819012345678',
			})),
		}
		const concertRpc = {
			listFollowed: vi.fn(async () => []),
			listByArtists: vi.fn(async () => []),
		}
		const identityVerificationRpc = {
			get: vi.fn(async () => activeIdentityVerification),
		}
		const journeyRpc = {
			list: vi.fn(async () => new Map([['event-1', 'tracking' as const]])),
		}

		const auth = {
			isAuthenticated: true,
			user: { profile: { email: 'a@example.com', email_verified: true } },
			signOut: vi.fn(async () => {
				ea.publish(new SignedOut('signed_out'))
				auth.isAuthenticated = false
			}),
		}

		const builder = createFixture
			.html('<settings-route></settings-route>')
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng: 'ja',
						resources: { ja: { translation: ja } },
						fallbackLng: 'ja',
					}
				}),
				Registration.instance(IAnalyticsService, createMockAnalytics()),
				Registration.instance(IAuthService, auth),
				Registration.instance(IUserRpcClient, userRpc),
				Registration.instance(IConcertRpcClient, concertRpc),
				Registration.instance(
					IIdentityVerificationRpcClient,
					identityVerificationRpc,
				),
				Registration.instance(ITicketJourneyRpcClient, journeyRpc),
				Registration.instance(IPushService, {
					resolvePushState: vi.fn(async () => 'needs-permission'),
				}),
				Registration.instance(IRouter, { load: vi.fn() }),
				Registration.instance(IFollowPlanStore, createMockFollowPlanStore()),
				...emailVerificationSheetFakes(),
				Registration.instance(IAudioEngine, { muted: false, volume: 0.5 }),
				Registration.instance(IAppConfig, { vapidPublicKey: '' }),
				Registration.instance(IConsentService, {
					analytics: true,
					sessionReplay: true,
				}),
				Registration.instance(IActionMenuService, { isLeftHanded: false }),
				HomeAreaSelectorStub,
				BottomSheetStub,
				BusyOnClickCustomAttribute,
				...SETTINGS_ROWS,
				SettingsRoute,
			)
			.build()
		const container = builder.container
		// Read by `signOut` above, which runs only after this line.
		const ea = container.get(IEventAggregator)

		// The signed-in account's state, as the app holds it after use.
		const userStore = container.get(IUserStore)
		const concertStore = container.get(IConcertStore)
		const identityVerifications = container.get(IIdentityVerificationService)
		const journeys = container.get(ITicketJourneyStore)
		await userStore.ensureLoaded('ja')
		await concertStore.listFollowed()
		concertStore.setDateGroups('JP-13|2026-04-01|artist-1', [])
		concertStore.addArtistWithConcerts('artist-1')
		await identityVerifications.get()
		await journeys.load()

		const fixture = await builder.started
		const name = fixture.appHost.querySelector(
			'[data-testid="settings-personal-details-row"]',
		)
		expect(name?.textContent).toContain('山田 花子')

		const signOut =
			fixture.appHost.querySelector<HTMLButtonElement>('.settings-sign-out')
		// At the bottom of the settings list, followed only by the Delete
		// account group, in the error (red) colour.
		const scroll = fixture.appHost.querySelector(
			'[data-testid="settings-scroll"]',
		)
		expect(
			scroll?.lastElementChild?.previousElementSibling?.contains(signOut),
		).toBe(true)
		expect(scroll?.lastElementChild?.getAttribute('data-testid')).toBe(
			'settings-delete-account-group',
		)
		expect(signOut?.querySelector('.settings-sign-out-text')).not.toBeNull()
		const textRule = settingsRowsCss.slice(
			settingsRowsCss.indexOf('.settings-sign-out-text {'),
		)
		expect(textRule.slice(0, textRule.indexOf('}'))).toContain(
			'color: var(--md-sys-color-error)',
		)

		signOut?.click()
		await new Promise((r) => setTimeout(r, 0))
		await tasksSettled()
		// Nothing happens until the fan confirms.
		expect(auth.signOut).not.toHaveBeenCalled()
		fixture.appHost
			.querySelector<HTMLButtonElement>(
				'[data-testid="settings-sign-out-confirm-confirm"]',
			)
			?.click()
		await new Promise((r) => setTimeout(r, 0))
		await tasksSettled()

		expect(auth.signOut).toHaveBeenCalledTimes(1)
		expect(userStore.current).toBeUndefined()
		expect(concertStore.peekDateGroups('JP-13|2026-04-01|artist-1')).toBeNull()
		expect(concertStore.artistsWithConcertsCount).toBe(0)
		expect(identityVerifications.current).toBeUndefined()
		expect(journeys.journeyMap.size).toBe(0)

		// The concert list is read again for whoever signs in next, not served
		// from the previous account's cache.
		auth.isAuthenticated = true
		await concertStore.listFollowed()
		expect(concertRpc.listFollowed).toHaveBeenCalledTimes(2)

		await fixture.stop(true)
	})
})

/** Settings as a guest sees it. */
async function renderGuest() {
	return createFixture
		.html('<settings-route></settings-route>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(IAnalyticsService, createMockAnalytics()),
			Registration.instance(IAuthService, {
				isAuthenticated: false,
				user: null,
				signOut: vi.fn(),
			}),
			Registration.instance(IUserRpcClient, { get: vi.fn() }),
			Registration.instance(IConcertRpcClient, {
				listFollowed: vi.fn(async () => []),
				listByArtists: vi.fn(async () => []),
			}),
			Registration.instance(IIdentityVerificationRpcClient, {
				get: vi.fn(async () => undefined),
			}),
			Registration.instance(ITicketJourneyRpcClient, {
				list: vi.fn(async () => new Map()),
			}),
			Registration.instance(IPushService, {
				resolvePushState: vi.fn(async () => 'needs-permission'),
			}),
			Registration.instance(IRouter, { load: vi.fn() }),
			Registration.instance(IFollowPlanStore, createMockFollowPlanStore()),
			...emailVerificationSheetFakes(),
			Registration.instance(IAudioEngine, { muted: false, volume: 0.5 }),
			Registration.instance(IAppConfig, { vapidPublicKey: '' }),
			Registration.instance(IConsentService, {
				analytics: true,
				sessionReplay: true,
			}),
			Registration.instance(IActionMenuService, { isLeftHanded: false }),
			HomeAreaSelectorStub,
			BottomSheetStub,
			BusyOnClickCustomAttribute,
			...SETTINGS_ROWS,
			SettingsRoute,
		)
		.build().started
}

describe('Sign Out for a guest (fixture)', () => {
	it('is not rendered for an unauthenticated user', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Sign out hidden for guests"
		const fixture = await renderGuest()

		// The guest sees the sign-in hero, and no Sign Out control anywhere.
		expect(
			fixture.appHost.querySelector('[data-testid="settings-sign-in"]'),
		).not.toBeNull()
		expect(fixture.appHost.querySelector('.settings-sign-out')).toBeNull()
		expect(
			fixture.appHost.querySelector('[data-testid="settings-sign-out-group"]'),
		).toBeNull()
		expect(fixture.appHost.textContent).not.toContain(ja.settings.signOut)

		await fixture.stop(true)
	})
})

describe('Delete account for a guest (fixture)', () => {
	it('is not rendered for an unauthenticated user', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Guest"
		const fixture = await renderGuest()

		expect(
			fixture.appHost.querySelector('[data-testid="settings-delete-account"]'),
		).toBeNull()
		expect(
			fixture.appHost.querySelector(
				'[data-testid="settings-delete-account-group"]',
			),
		).toBeNull()
		expect(fixture.appHost.textContent).not.toContain(ja.settings.deleteAccount)

		await fixture.stop(true)
	})
})
