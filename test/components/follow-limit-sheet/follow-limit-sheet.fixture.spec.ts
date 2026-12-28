import { IRouterEvents } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { IEventAggregator, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { AlreadyPayingError } from '../../../src/adapter/rpc/client/follow-plan-client'
import { FollowLimitSheet } from '../../../src/components/follow-limit-sheet/follow-limit-sheet'
import { PlanList } from '../../../src/components/plan-list/plan-list'
import type { Artist } from '../../../src/entities/artist'
import {
	type FollowPlanTier,
	tierSpec,
} from '../../../src/entities/follow-plan'
import { IAuthService } from '../../../src/services/auth-service'
import {
	ArtistFollowedAfterUpgrade,
	FollowLimitReached,
	FollowLimitReachedError,
} from '../../../src/services/follow-refusal'
import { IFollowStore } from '../../../src/services/follow-store'
import { createMockAnalytics } from '../../helpers/mock-analytics'
import { createMockAppConfig } from '../../helpers/mock-app-config'
import {
	fakePlanStore,
	fakeStripe,
	PERIOD_END,
	plan,
	planListDeps,
	snacksOf,
} from '../../helpers/plan-fixture'

const SPEC = 'components/infrastructure/fan/web/global/follow-limit-sheet'
const ARTIST: Artist = { id: 'tapped', name: 'The Tapped Band', mbid: '' }

/**
 * The shell-hosted sheet from its real template, with the real plan list.
 * It opens on FollowLimitReached, as every follow control publishes it.
 */
async function render(
	tier: FollowPlanTier | null,
	followCount = 30,
	opts: {
		serverPlan?: ReturnType<typeof plan>
		followError?: Error
		followHold?: (release: () => void) => void
		stripePublishableKey?: string
	} = {},
) {
	const store = fakePlanStore(plan(tier ?? 'liveHouse'))
	if (!tier) store.plan = undefined
	const stripe = fakeStripe()
	const navigationStart: Array<() => void> = []
	const routerEvents = {
		subscribe: (event: string, handler: () => void) => {
			if (event === 'au:router:navigation-start') navigationStart.push(handler)
			return { dispose: () => {} }
		},
	}
	const router = {
		load: vi.fn(async () => {
			for (const handler of navigationStart) handler()
			return true
		}),
	}
	const auth = { isAuthenticated: tier !== null, signUp: vi.fn(async () => {}) }
	const analytics = createMockAnalytics()
	const followStore = {
		followedCount: followCount,
		followedIds: new Set<string>(),
		follow: vi.fn(async (artist: Artist) => {
			const hold = opts.followHold
			if (hold) {
				// Held once: a later follow answers at once.
				opts.followHold = undefined
				await new Promise<void>((resolve) => hold(resolve))
			}
			const error = opts.followError
			if (error) {
				// Refused once: a later follow is after a plan change.
				opts.followError = undefined
				throw error
			}
			followStore.followedIds.add(artist.id)
		}),
		isAtLimit: () =>
			!!store.plan &&
			followStore.followedCount >= tierSpec(store.plan.tier).followLimit,
	}
	const fixture = await createFixture
		.html('<follow-limit-sheet></follow-limit-sheet>')
		.deps(
			...planListDeps(
				store,
				stripe,
				router,
				analytics,
				opts.stripePublishableKey
					? createMockAppConfig({
							environment: 'prod',
							stripePublishableKey: opts.stripePublishableKey,
						})
					: undefined,
			),
			Registration.instance(IAuthService, auth),
			Registration.instance(IFollowStore, followStore),
			Registration.instance(IRouterEvents, routerEvents),
			PlanList,
			FollowLimitSheet,
		)
		.build().started
	const ea = fixture.container.get(IEventAggregator)
	let limitPublished = 0
	ea.subscribe(FollowLimitReached, () => {
		limitPublished++
	})
	const followedAfter: Artist[] = []
	ea.subscribe(ArtistFollowedAfterUpgrade, (m) => followedAfter.push(m.artist))
	const snacks = snacksOf(fixture.container)
	const settle = async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	if (opts.serverPlan) {
		const next = opts.serverPlan
		store.refresh.mockImplementationOnce(async () => {
			store.plan = next
			return next
		})
	}
	ea.publish(new FollowLimitReached(ARTIST))
	await settle()
	const host = fixture.appHost
	const q = (id: string) =>
		host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
	const heading = () =>
		host.querySelector('.sheet-stub')?.getAttribute('data-heading')
	const tap = async (el: HTMLElement | null) => {
		el?.click()
		await settle()
	}
	return {
		fixture,
		store,
		stripe,
		router,
		auth,
		analytics,
		followStore,
		followedAfter,
		limitPublished: () => limitPublished,
		publish: (artist: Artist) => ea.publish(new FollowLimitReached(artist)),
		navigate: () => {
			for (const handler of navigationStart) handler()
		},
		snacks,
		q,
		heading,
		tap,
	}
}

describe('FollowLimitSheet', () => {
	it(`@spec components/infrastructure/fan/web/global/analytics "Limit reached on Discovery"`, async () => {
		window.history.replaceState(null, '', '/discovery')

		const r = await render('liveHouse')

		expect(r.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'follow_limit.shown',
			{ tier: 'live_house', source: 'discovery' },
		)
		window.history.replaceState(null, '', '/')
		await r.fixture.stop(true)
	})

	it('reports the sheet a guest sees, and the tier chosen in it', async () => {
		// @spec components/infrastructure/fan/web/global/analytics "Limit reached on Discovery"
		const guest = await render(null)
		expect(guest.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'follow_limit.shown',
			{ tier: 'guest', source: 'other' },
		)
		await guest.fixture.stop(true)

		const fan = await render('liveHouse')
		await fan.tap(fan.q('plan-action-arena'))
		expect(fan.analytics.capture).toHaveBeenLastCalledWith(
			'follow_plan.chosen',
			{ tier: 'arena', previous_tier: 'live_house' },
		)
		await fan.fixture.stop(true)
	})

	it(`@spec ${SPEC} "LIVE HOUSE fan at 30"`, async () => {
		const r = await render('liveHouse')

		expect(r.heading()).toBe(
			'無料の LIVE HOUSE プランでフォローできるのは30組までです',
		)
		expect(r.q('follow-limit-sheet')?.textContent).toContain(
			'The Tapped Band をフォローするには',
		)
		expect(r.q('plan-action-hall')?.textContent).toBe('このプランにする')
		expect(r.q('plan-action-arena')?.textContent).toBe('このプランにする')
		expect(r.q('follow-limit-tidy')?.textContent).toBe('整理する')
		expect(r.q('follow-limit-close')?.textContent).toBe('閉じる')
		expect(r.q('follow-limit-sheet')?.textContent).not.toMatch(/\bAI\b/)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Paid plans not on sale"`, async () => {
		const testMode = { stripePublishableKey: 'pk_test_123' }
		const fan = await render('liveHouse', 30, testMode)
		const sheet = fan.q('follow-limit-sheet')?.textContent
		expect(sheet).toContain(
			'The Tapped Band をフォローするには、フォロー中のアーティストを外してください。',
		)
		expect(sheet).toContain('有料プランは準備中です')
		expect(sheet).not.toContain('プランを大きくする')
		expect(fan.q('plan-action-hall')).toBeNull()
		await fan.fixture.stop(true)

		const guest = await render(null, 30, testMode)
		const invitation = guest.q('follow-limit-sheet')?.textContent
		expect(invitation).toContain('そのままアカウントに引き継がれます')
		expect(invitation).not.toMatch(/HALL|ARENA/)
		expect(guest.q('follow-limit-sign-up')).not.toBeNull()
		await guest.fixture.stop(true)

		const onSale = await render(null, 30, {
			stripePublishableKey: 'pk_live_123',
		})
		expect(onSale.q('follow-limit-sheet')?.textContent).toContain(
			'HALL や ARENA のプランで100組まで',
		)
		await onSale.fixture.stop(true)
	})

	it(`@spec ${SPEC} "ARENA fan at 100"`, async () => {
		const r = await render('arena', 100)

		expect(r.heading()).toBe('ARENA プランでフォローできるのは100組までです')
		expect(r.q('follow-limit-sheet')?.textContent).toContain(
			'100組が、フォローできるいちばん多い数です。',
		)
		expect(r.q('plan-list')).toBeNull()
		const buttons = [
			...(r.q('follow-limit-sheet')?.querySelectorAll('button') ?? []),
		].map((b) => b.textContent)
		expect(buttons).toEqual(['整理する', '閉じる'])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan tidies up"`, async () => {
		const r = await render('liveHouse')

		await r.tap(r.q('follow-limit-tidy'))

		expect(r.q('follow-limit-sheet')).toBeNull()
		expect(r.router.load).toHaveBeenCalledWith('/my-artists')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Pays for HALL from Discovery"`, async () => {
		const r = await render('liveHouse')

		await r.tap(r.q('plan-action-hall'))
		await r.tap(r.q('plan-pay-submit'))

		expect(r.store.plan?.tier).toBe('hall')
		expect(r.followStore.follow).toHaveBeenCalledWith(ARTIST)
		expect(r.followedAfter).toEqual([ARTIST])
		expect(r.q('follow-limit-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual([
			'HALL になりました',
			'The Tapped Band をフォローしました',
		])
		await r.fixture.stop(true)
	})

	it('does not follow the artist when the paid tier does not show in time', async () => {
		const r = await render('liveHouse')
		r.store.paidTierShows = false

		await r.tap(r.q('plan-action-hall'))
		await r.tap(r.q('plan-pay-submit'))

		expect(r.followStore.follow).not.toHaveBeenCalled()
		expect(r.followedAfter).toEqual([])
		await r.fixture.stop(true)
	})

	it('follows the artist after a change to ARENA in the sheet', async () => {
		const r = await render('hall', 50)

		await r.tap(r.q('plan-action-arena'))
		await r.tap(r.q('plan-upgrade-confirm'))

		expect(r.store.plan?.tier).toBe('arena')
		expect(r.followStore.follow).toHaveBeenCalledWith(ARTIST)
		expect(r.followedAfter).toEqual([ARTIST])
		expect(r.q('follow-limit-sheet')).toBeNull()
		await r.fixture.stop(true)
	})

	it('stays open when a sheet of the plan list is dismissed', async () => {
		const r = await render('liveHouse')
		await r.tap(r.q('plan-action-hall'))
		const pay = r.q('plan-pay-sheet')?.closest('bottom-sheet')

		pay?.dispatchEvent(new CustomEvent('sheet-closed', { bubbles: true }))
		await r.tap(null)

		expect(r.q('plan-pay-sheet')).toBeNull()
		expect(r.q('follow-limit-sheet')).not.toBeNull()
		await r.tap(r.q('plan-action-hall'))
		await r.tap(r.q('plan-pay-submit'))
		expect(r.followedAfter).toEqual([ARTIST])
		await r.fixture.stop(true)
	})

	it('keeps offering the plans when the server still refuses at the limit', async () => {
		// The tab counts 20 follows; the server counts 30 (another device).
		const r = await render('liveHouse', 20, {
			followError: new FollowLimitReachedError(),
		})

		expect(r.followStore.follow).toHaveBeenCalledOnce()
		expect(r.limitPublished()).toBe(1)
		expect(r.q('plan-action-hall')).not.toBeNull()
		await r.fixture.stop(true)
	})

	it('cannot be dismissed while a sheet of the plan list is open above it', async () => {
		const r = await render('liveHouse')
		const outer = () => r.q('follow-limit-sheet')?.closest('.sheet-stub')

		expect(outer()?.getAttribute('data-dismissable')).toBe('true')
		await r.tap(r.q('plan-action-hall'))
		expect(outer()?.getAttribute('data-dismissable')).toBe('false')
		await r.fixture.stop(true)
	})

	it('drops the open plan sheet when the plan read again is ARENA', async () => {
		// The fan moved to ARENA on another device; another refusal while a
		// confirmation of the open sheet is up reads the plan again.
		const r = await render('hall', 100)
		await r.tap(r.q('plan-action-arena'))
		const outer = () => r.q('follow-limit-sheet')?.closest('.sheet-stub')
		expect(outer()?.getAttribute('data-dismissable')).toBe('false')
		r.store.refresh.mockImplementationOnce(async () => {
			r.store.plan = plan('arena', { periodEndTime: PERIOD_END })
			return r.store.plan
		})

		r.publish({ id: 'b', name: 'B', mbid: '' })
		await r.tap(null)

		expect(r.q('plan-list')).toBeNull()
		expect(outer()?.getAttribute('data-dismissable')).toBe('true')
		await r.fixture.stop(true)
	})

	it('leaves a sheet opened meanwhile alone when the follow made on open ends', async () => {
		let finish: () => void = () => {}
		const r = await render('liveHouse', 20, {
			followHold: (release) => {
				finish = release
			},
		})
		expect(r.q('follow-limit-sheet')).not.toBeNull()

		// Another refusal opens the sheet for artist B while A is in flight.
		r.followStore.followedCount = 30
		r.publish({ id: 'b', name: 'B', mbid: '' })
		await r.tap(null)
		finish()
		await r.tap(null)

		expect(r.q('follow-limit-sheet')).not.toBeNull()
		expect(r.followedAfter.map((a) => a.id)).toEqual(['tapped'])
		await r.fixture.stop(true)
	})

	it('stays open for a payment started while the follow made on open is in flight', async () => {
		let finish: () => void = () => {}
		const r = await render('liveHouse', 20, {
			followHold: (release) => {
				finish = release
			},
		})
		await r.tap(r.q('plan-action-hall'))

		finish()
		await r.tap(null)
		expect(r.q('plan-pay-sheet')).not.toBeNull()
		await r.tap(r.q('plan-pay-submit'))

		expect(r.followStore.follow).toHaveBeenCalledOnce()
		expect(r.followedAfter.map((a) => a.id)).toEqual(['tapped'])
		await r.fixture.stop(true)
	})

	it('follows again after a plan change when the follow made on open is refused', async () => {
		// The server counts 30 (another device) and answers the follow made on
		// open only after the fan has upgraded in the sheet.
		let finish: () => void = () => {}
		const r = await render('liveHouse', 20, {
			followError: new FollowLimitReachedError(),
			followHold: (release) => {
				finish = release
			},
		})
		await r.tap(r.q('plan-action-hall'))
		await r.tap(r.q('plan-pay-submit'))

		finish()
		await r.tap(null)

		expect(r.followStore.follow).toHaveBeenCalledTimes(2)
		expect(r.followedAfter.map((a) => a.id)).toEqual(['tapped'])
		await r.fixture.stop(true)
	})

	it('closes when a link in it opens another screen', async () => {
		const r = await render('liveHouse')

		await r.tap(r.q('plan-link-commercial-transactions'))

		expect(r.router.load).toHaveBeenCalledWith('/legal/commercial-transactions')
		expect(r.q('follow-limit-sheet')).toBeNull()
		await r.fixture.stop(true)
	})

	it('stays open through a navigation while a payment is in flight', async () => {
		const r = await render('liveHouse')
		await r.tap(r.q('plan-action-hall'))
		let confirm: (v: object) => void = () => {}
		r.stripe.confirmPlanPayment.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					confirm = resolve
				}),
		)
		r.q('plan-pay-submit')?.click()
		await r.tap(null)

		// A back gesture starts a navigation the sheet did not ask for.
		r.navigate()
		await r.tap(null)
		expect(r.q('follow-limit-sheet')).not.toBeNull()

		confirm({})
		await r.tap(null)
		expect(r.followedAfter).toEqual([ARTIST])
		await r.fixture.stop(true)
	})

	it('follows the artist when the server says the fan already paid', async () => {
		const r = await render('liveHouse')
		r.store.subscribe.mockRejectedValueOnce(
			new AlreadyPayingError(new Error('FailedPrecondition')),
		)

		await r.tap(r.q('plan-action-hall'))
		await r.tap(r.q('plan-pay-submit'))

		expect(r.store.plan?.tier).toBe('hall')
		expect(r.followStore.follow).toHaveBeenCalledWith(ARTIST)
		expect(r.followedAfter).toEqual([ARTIST])
		expect(r.q('follow-limit-sheet')).toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Plan changed since it was last read"`, async () => {
		const r = await render('liveHouse', 30, {
			serverPlan: plan('hall', { periodEndTime: PERIOD_END }),
		})

		expect(r.followStore.follow).toHaveBeenCalledWith(ARTIST)
		expect(r.followedAfter).toEqual([ARTIST])
		expect(r.q('follow-limit-sheet')).toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Guest at 30"`, async () => {
		const r = await render(null)

		expect(r.heading()).toBe('ゲストのままフォローできるのは30組までです')
		expect(r.q('follow-limit-sheet')?.textContent).toContain(
			'アカウントを作ると、HALL や ARENA のプランで100組までフォローできます。今フォロー中の30組は、そのままアカウントに引き継がれます。',
		)
		expect(r.q('plan-list')).toBeNull()
		expect(r.q('follow-limit-sign-up')?.textContent).toBe('Sign Up')
		expect(r.q('follow-limit-close')?.textContent).toBe('閉じる')
		await r.tap(r.q('follow-limit-sign-up'))
		expect(r.auth.signUp).toHaveBeenCalledWith(
			expect.objectContaining({ source: 'follow_limit_sheet' }),
		)
		await r.fixture.stop(true)
	})
})
