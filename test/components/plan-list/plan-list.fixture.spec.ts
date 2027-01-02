import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it, vi } from 'vitest'

import {
	AlreadyPayingError,
	QuoteExpiredError,
} from '../../../src/adapter/rpc/client/follow-plan-client'
import {
	type KeepPickerRequestedDetail,
	PlanList,
	type PlanListContext,
} from '../../../src/components/plan-list/plan-list'
import type { AppConfig } from '../../../src/config/app-config'
import type { FollowPlan } from '../../../src/entities/follow-plan'
import translation from '../../../src/locales/ja/translation.json'
import { createMockAnalytics } from '../../helpers/mock-analytics'
import { createMockAppConfig } from '../../helpers/mock-app-config'
import {
	fakePlanStore,
	fakeStripe,
	fakeUsers,
	PERIOD_END,
	plan,
	planListDeps,
	QUOTE_TIME,
	snacksOf,
} from '../../helpers/plan-fixture'

const SPEC = 'components/infrastructure/fan/web/global/plan-list'

/**
 * The plan list from its real template and Japanese copy. The host binds the
 * plan the store holds, as the Plan screen and the follow-limit sheet do, so
 * a change the store records shows in the list.
 */
async function render(
	initial: FollowPlan,
	context: PlanListContext,
	followCount = 0,
	config: AppConfig = createMockAppConfig(),
	users = fakeUsers(),
) {
	const store = fakePlanStore(initial)
	const router = { load: vi.fn(async () => true) }
	const stripe = fakeStripe()
	const analytics = createMockAnalytics()
	const keepRequests: KeepPickerRequestedDetail[] = []
	const planChanged: string[] = []
	const fixture = await createFixture(
		`<plan-list context.bind="context" plan.bind="store.plan" follow-count.bind="followCount"
			keep-picker-requested.trigger="keep($event.detail)"
			plan-changed.trigger="changed($event.detail.tier)"></plan-list>`,
		class Host {
			public store = store
			public context = context
			public followCount = followCount
			public keep(detail: KeepPickerRequestedDetail) {
				keepRequests.push(detail)
			}
			public changed(tier: string) {
				planChanged.push(tier)
			}
		},
		[
			...planListDeps(store, stripe, router, analytics, config, users),
			PlanList,
		],
	).started
	const snacks = snacksOf(fixture.container)
	const host = fixture.appHost
	const card = (tier: string) =>
		host.querySelector<HTMLElement>(`[data-testid="plan-tier-${tier}"]`)
	const action = (tier: string) =>
		host.querySelector<HTMLButtonElement>(`[data-testid="plan-action-${tier}"]`)
	const byTestId = (id: string) =>
		host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
	const tap = async (el: HTMLElement | null) => {
		el?.click()
		await tasksSettled()
		// Let the awaited store calls behind a tap settle.
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	return {
		fixture,
		store,
		stripe,
		router,
		users,
		analytics,
		snacks,
		keepRequests,
		planChanged,
		card,
		action,
		byTestId,
		tap,
	}
}

describe('PlanList', () => {
	it(`@spec ${SPEC} "LIVE HOUSE fan"`, async () => {
		const { fixture, card } = await render(plan('liveHouse'), 'plan')

		expect(card('liveHouse')?.textContent).toContain('LIVE HOUSE')
		expect(card('liveHouse')?.textContent).toContain('30組までフォロー')
		expect(card('liveHouse')?.textContent).toContain('無料')
		expect(card('hall')?.textContent).toContain('50組までフォロー')
		expect(card('hall')?.textContent).toContain('月300円 (税込)')
		expect(card('arena')?.textContent).toContain('100組までフォロー')
		expect(card('arena')?.textContent).toContain('月700円 (税込)')
		// In order, smallest first.
		const tiers = [
			...fixture.appHost.querySelectorAll('[data-testid^="plan-tier-"]'),
		].map((el) => el.getAttribute('data-tier'))
		expect(tiers).toEqual(['liveHouse', 'hall', 'arena'])
		expect(card('liveHouse')?.textContent).toContain('今のプラン')
		expect(card('hall')?.textContent).not.toContain('今のプラン')
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Legal links"`, async () => {
		for (const context of ['plan', 'limit'] as const) {
			const { fixture, byTestId } = await render(plan('liveHouse'), context)

			expect(byTestId('plan-list-note')?.textContent).toContain(
				'有料プランは毎月自動で更新されます。いつでも変更・解約でき、解約しても、お支払い済みの期間の終わりまでは今のプランのまま使えます。',
			)
			expect(
				byTestId('plan-link-commercial-transactions')?.getAttribute('href'),
			).toBe('/legal/commercial-transactions')
			expect(byTestId('plan-link-commercial-transactions')?.textContent).toBe(
				'特定商取引法に基づく表記',
			)
			expect(byTestId('plan-link-terms')?.getAttribute('href')).toBe(
				'/legal/terms',
			)
			expect(byTestId('plan-link-terms')?.textContent).toBe('利用規約')
			await fixture.stop(true)
		}
	})

	it('reports the tier chosen on the Plan screen with the tier the fan had', async () => {
		const { fixture, action, analytics, tap } = await render(
			plan('hall'),
			'plan',
		)

		await tap(action('liveHouse'))

		expect(analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'follow_plan.chosen',
			{ tier: 'live_house', previous_tier: 'hall' },
		)
		await fixture.stop(true)
	})

	const prodConfig = (stripePublishableKey: string) =>
		createMockAppConfig({ environment: 'prod', stripePublishableKey })

	it(`@spec ${SPEC} "Paid tiers not on sale yet"`, async () => {
		for (const context of ['plan', 'limit'] as const) {
			const { fixture, card, byTestId } = await render(
				plan('liveHouse'),
				context,
				0,
				prodConfig('pk_test_123'),
			)

			expect(card('hall')?.textContent).toContain('50組までフォロー')
			expect(card('hall')?.textContent).toContain('月300円 (税込)')
			expect(card('arena')?.textContent).toContain('100組までフォロー')
			expect(card('arena')?.textContent).toContain('月700円 (税込)')
			expect(
				fixture.appHost.querySelectorAll('[data-testid^="plan-action-"]'),
			).toHaveLength(0)
			expect(byTestId('plan-list-preparing')?.textContent).toBe(
				'有料プランは準備中です。もうしばらくお待ちください。',
			)
			await fixture.stop(true)
		}
	})

	it(`@spec ${SPEC} "Paid tiers on sale"`, async () => {
		for (const context of ['plan', 'limit'] as const) {
			const { fixture, action, byTestId } = await render(
				plan('liveHouse'),
				context,
				0,
				prodConfig('pk_live_123'),
			)

			expect(action('hall')?.textContent).toBe('このプランにする')
			expect(action('arena')?.textContent).toBe('このプランにする')
			expect(byTestId('plan-list-preparing')).toBeNull()
			expect(fixture.appHost.textContent).not.toContain('準備中')
			await fixture.stop(true)
		}
	})

	it('sells the paid tiers outside production with a test key', async () => {
		const { fixture, action, byTestId } = await render(
			plan('liveHouse'),
			'plan',
			0,
			createMockAppConfig({
				environment: 'dev',
				stripePublishableKey: 'pk_test_123',
			}),
		)

		expect(action('hall')).not.toBeNull()
		expect(action('arena')).not.toBeNull()
		expect(byTestId('plan-list-preparing')).toBeNull()
		await fixture.stop(true)
	})

	it('never mentions AI', async () => {
		const { fixture } = await render(plan('liveHouse'), 'plan')
		expect(fixture.appHost.textContent).not.toMatch(/\bAI\b/)
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Limit sheet at LIVE HOUSE"`, async () => {
		const { fixture, action } = await render(plan('liveHouse'), 'limit')

		expect(action('hall')?.textContent).toBe('このプランにする')
		expect(action('hall')?.hasAttribute('data-variant')).toBe(false)
		expect(action('arena')?.textContent).toBe('このプランにする')
		expect(action('arena')?.getAttribute('data-variant')).toBe('outlined')
		expect(action('liveHouse')).toBeNull()
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Limit sheet at ARENA"`, async () => {
		const { fixture } = await render(plan('arena'), 'limit')

		expect(
			fixture.appHost.querySelectorAll('[data-testid^="plan-action-"]'),
		).toHaveLength(0)
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Plan screen at HALL"`, async () => {
		const { fixture, action } = await render(
			plan('hall', { periodEndTime: PERIOD_END }),
			'plan',
		)

		expect(action('liveHouse')?.textContent).toBe('このプランに戻す')
		expect(action('arena')?.textContent).toBe('このプランにする')
		expect(action('hall')).toBeNull()
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Scheduled downgrade withdrawn"`, async () => {
		const { fixture, store, action, byTestId, tap } = await render(
			plan('hall', { nextTier: 'liveHouse', periodEndTime: PERIOD_END }),
			'plan',
		)
		expect(byTestId('plan-date-hall')?.textContent).toBe('1月7日まで')
		expect(byTestId('plan-date-liveHouse')?.textContent).toBe('1月7日から')
		expect(action('hall')?.textContent).toBe('このプランを続ける')

		// SetTier to the current tier withdraws the scheduled change.
		store.setTierResult = () => plan('hall', { periodEndTime: PERIOD_END })
		await tap(action('hall'))

		expect(store.setTier).toHaveBeenCalledWith('hall', undefined)
		expect(byTestId('plan-date-hall')).toBeNull()
		expect(byTestId('plan-date-liveHouse')).toBeNull()
		expect(action('hall')).toBeNull()
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Terms on the payment confirmation"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))

		const text = r.byTestId('plan-pay-sheet')?.textContent
		expect(text).toContain('月300円 (税込)')
		expect(text).toContain('1年間の合計')
		expect(text).toContain('3,600円 (税込)')
		expect(text).toContain('お支払いが完了するとすぐに使えます')
		expect(text).toContain('解約するまで毎月同じ日に自動で更新されます')
		expect(text).toContain('Plan 画面から変更・解約')
		expect(text).toContain('残りの期間分の返金はありません')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Terms on the upgrade confirmation"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))

		const sheet = r.byTestId('plan-upgrade-sheet')
		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('200円 (税込)')
		expect(r.byTestId('plan-upgrade-next')?.textContent).toBe(
			'1月7日に 700円 (税込)',
		)
		expect(sheet?.textContent).toContain(
			'ARENA は解約するまで毎月自動で更新されます (1年間で8,400円、税込)',
		)
		expect(sheet?.textContent).toContain('残りの期間分の返金はありません')
		expect(
			[...(sheet?.querySelectorAll('a') ?? [])].map((a) =>
				a.getAttribute('href'),
			),
		).toEqual(['/legal/commercial-transactions', '/legal/terms'])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "The form's text on future charges"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))

		expect(r.stripe.createElement).toHaveBeenCalledExactlyOnceWith(
			'payment',
			expect.objectContaining({ business: { name: 'Liverty Music' } }),
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "No sign-up in the card form"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))

		expect(r.stripe.createElement).toHaveBeenCalledExactlyOnceWith(
			'payment',
			expect.objectContaining({ wallets: { link: 'never' } }),
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan pays for HALL"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))

		const sheet = r.byTestId('plan-pay-sheet')
		expect(sheet?.textContent).toContain('HALL')
		expect(sheet?.textContent).toContain('50組までフォローできます')
		expect(sheet?.textContent).toContain('月300円 (税込)')
		expect(sheet?.textContent).toContain('今日お支払いいただき')
		expect(sheet?.textContent).toContain('毎月同じ日に自動で更新')
		expect(sheet?.textContent).toContain('Plan 画面から変更・解約')
		expect(sheet?.textContent).toContain('特定商取引法に基づく表記')
		expect(sheet?.textContent).toContain('利用規約')
		expect(r.stripe.createPlanElements).toHaveBeenCalledWith(300)
		expect(r.stripe.paymentElement.mount).toHaveBeenCalled()

		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.store.subscribe).toHaveBeenCalledExactlyOnceWith('hall')
		expect(r.stripe.confirmPlanPayment).toHaveBeenCalledExactlyOnceWith(
			expect.anything(),
			expect.anything(),
			'pi_secret',
		)

		expect(r.store.awaitPaidTier).toHaveBeenCalledWith('hall')
		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toContain('HALL になりました')
		expect(r.planChanged).toEqual(['hall'])
		expect(r.card('hall')?.textContent).toContain('今のプラン')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan leaves the card form"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))
		expect(r.stripe.paymentElement.mount).toHaveBeenCalled()

		await r.tap(
			[...(r.byTestId('plan-pay-sheet')?.querySelectorAll('button') ?? [])]
				.filter((b) => b.textContent === 'やめる')
				.at(0) ?? null,
		)

		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.store.subscribe).not.toHaveBeenCalled()
		expect(r.stripe.confirmPlanPayment).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Card details incomplete"`, async () => {
		const r = await render(plan('liveHouse'), 'plan')
		await r.tap(r.action('hall'))
		r.stripe.submitResult = { errorKey: 'payment.error.cardDetails' }

		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-pay-error')?.textContent).toBe(
			translation.payment.error.cardDetails,
		)
		expect(r.store.subscribe).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it('says so when the card form cannot be shown', async () => {
		const r = await render(plan('liveHouse'), 'plan')
		r.stripe.createPlanElements.mockRejectedValueOnce(new Error('blocked'))

		await r.tap(r.action('hall'))

		expect(r.byTestId('plan-pay-error')).not.toBeNull()
		expect((r.byTestId('plan-pay-submit') as HTMLButtonElement).disabled).toBe(
			true,
		)
		await r.fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/plan-list "Second tap while the payment is confirmed"
	it('accepts no second tap and no dismiss while the payment is being confirmed', async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))
		let release: () => void = () => {}
		r.stripe.confirmPlanPayment.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = () => resolve({})
				}),
		)
		const submit = r.byTestId('plan-pay-submit')

		submit?.click()
		await tasksSettled()
		expect(submit?.getAttribute('aria-busy')).toBe('true')
		// The button's progress stands for the wait: no skeleton is added.
		// @spec components/infrastructure/fan/web/global/ui-primitives "Refining a search and confirming a payment"
		expect(r.fixture.appHost.querySelector('.skeleton')).toBeNull()
		// Nor can the sheet be dismissed while the payment is in flight.
		const sheet = r.byTestId('plan-pay-sheet')?.closest('.sheet-stub')
		expect(sheet?.getAttribute('data-dismissable')).toBe('false')
		submit?.click()
		release()
		await r.tap(null)

		expect(r.stripe.confirmPlanPayment).toHaveBeenCalledTimes(1)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Card declined"`, async () => {
		const r = await render(plan('liveHouse'), 'plan')
		await r.tap(r.action('hall'))
		r.stripe.confirmResult = { errorKey: 'payment.error.declined' }

		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-pay-sheet')).not.toBeNull()
		expect(r.byTestId('plan-pay-error')?.textContent).toBe(
			'カードを利用できませんでした。',
		)
		expect(r.store.plan?.tier).toBe('liveHouse')
		expect(r.store.awaitPaidTier).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Plan not ready in time"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))
		r.store.paidTierShows = false

		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual([
			'お支払いが完了しました。プランの切り替えまで、少しお待ちください。',
		])
		expect(r.planChanged).toEqual([])
		await r.fixture.stop(true)
	})

	const unverified = () =>
		render(
			plan('liveHouse'),
			'plan',
			0,
			createMockAppConfig(),
			fakeUsers(false),
		)

	it(`@spec ${SPEC} "Not verified"`, async () => {
		for (const tier of ['hall', 'arena']) {
			const r = await unverified()

			await r.tap(r.action(tier))

			expect(r.byTestId('plan-pay-sheet')).toBeNull()
			expect(r.stripe.createPlanElements).not.toHaveBeenCalled()
			expect(r.byTestId('plan-email-sheet')?.textContent).toContain(
				translation.emailVerification.required.body,
			)
			await r.tap(r.byTestId('email-unverified-settings'))
			expect(r.router.load).toHaveBeenCalledExactlyOnceWith('/settings')
			await r.fixture.stop(true)
		}
	})

	it(`@spec ${SPEC} "Refused by the server"`, async () => {
		const r = await render(plan('liveHouse'), 'plan')
		r.store.subscribe.mockRejectedValueOnce(
			new AlreadyPayingError(new Error('FailedPrecondition')),
		)
		// The copy at hand says verified; the User read again does not.
		r.users.refresh.mockResolvedValueOnce({
			id: 'user-1',
			emailVerified: false,
		})

		await r.tap(r.action('hall'))
		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-email-sheet')?.textContent).toContain(
			translation.emailVerification.required.body,
		)
		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.store.awaitPaidTier).not.toHaveBeenCalled()
		expect(r.snacks).toEqual([])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Already paid before the notice arrived"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		r.store.subscribe.mockRejectedValueOnce(
			new AlreadyPayingError(new Error('FailedPrecondition')),
		)

		await r.tap(r.action('hall'))
		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.stripe.confirmPlanPayment).not.toHaveBeenCalled()
		expect(r.store.awaitPaidTier).toHaveBeenCalledWith(null)
		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.byTestId('plan-pay-error')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual(['HALL になりました'])
		expect(r.planChanged).toEqual(['hall'])
		await r.fixture.stop(true)
	})

	it('announces the tier the fan already pays for, not the one tapped', async () => {
		const r = await render(plan('liveHouse'), 'limit')
		r.store.subscribe.mockRejectedValueOnce(
			new AlreadyPayingError(new Error('FailedPrecondition')),
		)
		r.store.paidTier = 'hall'

		await r.tap(r.action('arena'))
		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.snacks.map((s) => s.message)).toEqual(['HALL になりました'])
		expect(r.planChanged).toEqual(['hall'])
		await r.fixture.stop(true)
	})

	it('says the plan will be ready shortly when an earlier payment has not shown yet', async () => {
		const r = await render(plan('liveHouse'), 'plan')
		r.store.subscribe.mockRejectedValueOnce(
			new AlreadyPayingError(new Error('FailedPrecondition')),
		)
		r.store.paidTierShows = false

		await r.tap(r.action('hall'))
		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.snacks.map((s) => [s.message, s.severity])).toEqual([
			[
				'お支払いが完了しました。プランの切り替えまで、少しお待ちください。',
				'info',
			],
		])
		expect(r.planChanged).toEqual([])
		await r.fixture.stop(true)
	})

	it('says the payment failed when confirming it throws', async () => {
		const r = await render(plan('liveHouse'), 'plan')
		await r.tap(r.action('hall'))
		r.stripe.confirmPlanPayment.mockRejectedValueOnce(new Error('network'))

		await r.tap(r.byTestId('plan-pay-submit'))

		expect(r.byTestId('plan-pay-sheet')).not.toBeNull()
		expect(r.byTestId('plan-pay-error')?.textContent).toBe(
			'カードを確認できませんでした。もう一度お試しください。',
		)
		expect(r.store.awaitPaidTier).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it.each([
		[
			Code.ResourceExhausted,
			'操作が続いたため、受け付けられませんでした。少し時間を置いてもう一度お試しください。',
		],
		[
			Code.Unavailable,
			'お支払いの準備が終わりませんでした。少し時間を置いてもう一度お試しください。',
		],
	])(
		'says to try later when starting the payment answers %s',
		async (code, message) => {
			const r = await render(plan('liveHouse'), 'plan')
			await r.tap(r.action('hall'))
			r.store.subscribe.mockRejectedValueOnce(new ConnectError('refused', code))

			await r.tap(r.byTestId('plan-pay-submit'))

			expect(r.byTestId('plan-pay-error')?.textContent).toBe(message)
			expect(r.store.subscribe).toHaveBeenCalledTimes(1)
			await r.fixture.stop(true)
		},
	)

	it('says to try later when reading the amounts or the change is refused for too many calls', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		const refused = new ConnectError('refused', Code.ResourceExhausted)
		r.store.previewError = refused
		await r.tap(r.action('arena'))
		expect(r.byTestId('plan-quote-failed')?.textContent).toBe(
			'操作が続いたため、受け付けられませんでした。少し時間を置いてもう一度お試しください。',
		)

		r.store.previewError = null
		await r.tap(r.byTestId('plan-quote-retry'))
		r.store.setTierError = refused
		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.snacks.map((s) => [s.message, s.detail])).toEqual([
			['プランを変更できませんでした', translation.failure.tooMany.title],
		])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Choosing a plan again while the payment is reflected"`, async () => {
		const r = await render(plan('liveHouse'), 'limit')
		await r.tap(r.action('hall'))
		r.store.paidTierShows = false
		await r.tap(r.byTestId('plan-pay-submit'))
		expect(r.store.paymentPending).toBe(true)

		await r.tap(r.action('hall'))

		expect(r.store.subscribe).toHaveBeenCalledOnce()
		expect(r.byTestId('plan-pay-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual([
			'お支払いが完了しました。プランの切り替えまで、少しお待ちください。',
			'お支払いが完了しました。プランの切り替えまで、少しお待ちください。',
		])
		await r.fixture.stop(true)
	})

	it('keeps the fan on the screen while the payment is being confirmed', async () => {
		const r = await render(plan('liveHouse'), 'plan')
		await r.tap(r.action('hall'))
		r.stripe.confirmPlanPayment.mockImplementationOnce(
			() => new Promise(() => {}),
		)
		r.byTestId('plan-pay-submit')?.click()
		await tasksSettled()

		r.byTestId('plan-pay-sheet')
			?.querySelector<HTMLElement>('a[href="/legal/terms"]')
			?.click()
		await tasksSettled()

		expect(r.fixture.container.get(IRouter).load).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "HALL to ARENA"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))

		const sheet = r.byTestId('plan-upgrade-sheet')
		expect(sheet?.textContent).toContain('100組までフォローできます')
		expect(sheet?.textContent).toContain('月700円 (税込)')
		expect(sheet?.textContent).toContain('登録済みのカード')
		expect(r.store.subscribe).not.toHaveBeenCalled()
		expect(r.byTestId('plan-upgrade-confirm')?.textContent).toBe('ARENA にする')

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		// Charged as of the quote on screen.
		expect(r.store.setTier).toHaveBeenCalledWith('arena', QUOTE_TIME)
		expect(r.store.plan?.tier).toBe('arena')
		expect(r.byTestId('plan-upgrade-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toContain('ARENA になりました')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Halfway through the period"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')

		await r.tap(r.action('arena'))

		expect(r.store.previewTier).toHaveBeenCalledExactlyOnceWith('arena')
		expect(r.byTestId('plan-upgrade-quote')?.textContent).toContain(
			'今日のお支払い',
		)
		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('200円 (税込)')
		expect(r.byTestId('plan-upgrade-next')?.textContent).toBe(
			'1月7日に 700円 (税込)',
		)
		expect(r.byTestId('plan-upgrade-note')?.textContent).toBe(
			'今日のお支払いは、1月7日までの差額です。',
		)
		expect(r.store.setTier).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Difference too small to charge today"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		r.store.quote = {
			...r.store.quote,
			chargeAmountYen: 0,
			nextChargeAmountYen: 713,
		}

		await r.tap(r.action('arena'))

		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('0円 (税込)')
		expect(r.byTestId('plan-upgrade-next')?.textContent).toBe(
			'1月7日に 713円 (税込)',
		)
		expect(r.byTestId('plan-upgrade-note')?.textContent).toContain(
			'次回のお支払いに加えます',
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Amounts cannot be read"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		r.store.previewError = new Error('unavailable')
		await r.tap(r.action('arena'))

		const confirm = () =>
			r.byTestId('plan-upgrade-confirm') as HTMLButtonElement
		expect(r.byTestId('plan-quote-failed')?.textContent).toBe(
			'金額を確認できませんでした。',
		)
		expect(confirm().disabled).toBe(true)
		await r.tap(confirm())
		expect(r.store.setTier).not.toHaveBeenCalled()

		r.store.previewError = null
		await r.tap(r.byTestId('plan-quote-retry'))

		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('200円 (税込)')
		expect(confirm().disabled).toBe(false)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Quote expired"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.setTierError = new QuoteExpiredError(new Error('aborted'))
		const later = new Date('2026-12-22T05:00:00Z')
		r.store.quote = {
			chargeAmountYen: 190,
			nextChargeAmountYen: 700,
			nextChargeTime: PERIOD_END,
			quoteTime: later,
		}

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.byTestId('plan-quote-updated')).not.toBeNull()
		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('190円 (税込)')
		expect(r.store.plan?.tier).toBe('hall')
		expect(r.snacks).toEqual([])

		r.store.setTierError = null
		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.store.setTier).toHaveBeenLastCalledWith('arena', later)
		expect(r.byTestId('plan-upgrade-sheet')).toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Renewed while the sheet was open"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		// The plan renewed: the server refuses the old quote and quotes the
		// new period, while the plan the app holds still ends on January 7.
		r.store.setTierError = new QuoteExpiredError(new Error('aborted'))
		r.store.quote = {
			chargeAmountYen: 390,
			nextChargeAmountYen: 700,
			nextChargeTime: new Date('2027-02-07T00:00:00Z'),
			quoteTime: new Date('2027-01-07T01:00:00Z'),
		}

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('390円 (税込)')
		expect(r.byTestId('plan-upgrade-next')?.textContent).toBe(
			'2月7日に 700円 (税込)',
		)
		expect(r.byTestId('plan-upgrade-note')?.textContent).toBe(
			'今日のお支払いは、2月7日までの差額です。',
		)
		expect(r.store.plan?.tier).toBe('hall')
		await r.fixture.stop(true)
	})

	it('does not allow a confirmation while the amounts are being read', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		r.store.previewTier.mockImplementationOnce(() => new Promise(() => {}))

		await r.tap(r.action('arena'))

		expect(r.byTestId('plan-quote-loading')).not.toBeNull()
		expect(
			(r.byTestId('plan-upgrade-confirm') as HTMLButtonElement).disabled,
		).toBe(true)
		await r.fixture.stop(true)
	})

	it('does not call the amounts updated when they cannot be read again', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.setTierError = new QuoteExpiredError(new Error('aborted'))
		r.store.previewError = new Error('unavailable')

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.byTestId('plan-quote-failed')).not.toBeNull()
		expect(r.byTestId('plan-quote-updated')).toBeNull()
		await r.fixture.stop(true)
	})

	it('drops an upgrade quote that arrives after its sheet was closed', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		let answer = () => {}
		r.store.previewTier.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = () => resolve(r.store.quote)
				}),
		)
		await r.tap(r.action('arena'))
		await r.tap(
			[...(r.byTestId('plan-upgrade-sheet')?.querySelectorAll('button') ?? [])]
				.filter((b) => b.textContent === 'やめる')
				.at(0) ?? null,
		)
		await r.tap(r.action('liveHouse'))

		answer()
		await r.tap(null) // let the late answer arrive
		await r.tap(r.byTestId('plan-downgrade-confirm'))

		// A downgrade carries no quote.
		expect(r.store.setTier).toHaveBeenCalledExactlyOnceWith(
			'liveHouse',
			undefined,
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Upgrade refused by the card"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'
		r.stripe.savedCardResult = { errorKey: 'payment.error.declined' }

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.stripe.completeSavedCardPayment).toHaveBeenCalledWith(
			'pi_upgrade_secret',
		)
		expect(r.byTestId('plan-upgrade-error')?.textContent).toBe(
			'カードを利用できませんでした。',
		)
		// The card form takes the amount the fan confirmed.
		expect(r.stripe.createPlanElements).toHaveBeenCalledExactlyOnceWith(200)
		expect(r.stripe.paymentElement.mount).toHaveBeenCalledExactlyOnceWith(
			r.byTestId('plan-upgrade-card'),
		)
		expect(r.byTestId('plan-upgrade-today')?.textContent).toBe('200円 (税込)')
		expect(r.byTestId('plan-upgrade-confirm')).toBeNull()
		expect(r.store.plan?.tier).toBe('hall')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Another card pays the upgrade"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'
		r.stripe.savedCardResult = { errorKey: 'payment.error.declined' }
		await r.tap(r.byTestId('plan-upgrade-confirm'))

		await r.tap(r.byTestId('plan-upgrade-pay'))

		expect(r.stripe.confirmPlanPayment).toHaveBeenCalledExactlyOnceWith(
			expect.anything(),
			expect.anything(),
			'pi_upgrade_secret',
		)
		expect(r.store.subscribe).not.toHaveBeenCalled()
		expect(r.store.awaitPaidTier).toHaveBeenCalledExactlyOnceWith('arena')
		expect(r.byTestId('plan-upgrade-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual(['ARENA になりました'])
		await r.fixture.stop(true)
	})

	it('waits for ARENA once the saved card is authenticated', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.stripe.createPlanElements).not.toHaveBeenCalled()
		expect(r.store.awaitPaidTier).toHaveBeenCalledExactlyOnceWith('arena')
		expect(r.byTestId('plan-upgrade-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual(['ARENA になりました'])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Authentication failed"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'
		r.stripe.savedCardResult = { errorKey: 'payment.error.declined' }

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.byTestId('plan-upgrade-error')?.textContent).toBe(
			'カードを利用できませんでした。',
		)
		expect(r.stripe.paymentElement.mount).toHaveBeenCalledOnce()
		expect(r.byTestId('plan-upgrade-pay')).not.toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "The network drops during an upgrade"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'
		r.stripe.savedCardResult = { errorKey: 'payment.error.failed' }

		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.byTestId('plan-upgrade-error')).not.toBeNull()
		expect(r.stripe.createPlanElements).not.toHaveBeenCalled()

		r.stripe.savedCardResult = {}
		await r.tap(r.byTestId('plan-upgrade-confirm'))

		expect(r.store.setTier).toHaveBeenCalledTimes(2)
		expect(r.byTestId('plan-upgrade-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual(['ARENA になりました'])
		await r.fixture.stop(true)
	})

	it('starts a new upgrade after the fan left one unpaid', async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 'plan')
		await r.tap(r.action('arena'))
		r.store.upgradeSecret = 'pi_upgrade_secret'
		r.stripe.savedCardResult = { errorKey: 'payment.error.declined' }
		await r.tap(r.byTestId('plan-upgrade-confirm'))
		await r.tap(
			[...(r.byTestId('plan-upgrade-sheet')?.querySelectorAll('button') ?? [])]
				.filter((b) => b.textContent === 'やめる')
				.at(0) ?? null,
		)
		expect(r.store.plan?.tier).toBe('hall')

		await r.tap(r.action('arena'))

		expect(r.byTestId('plan-upgrade-error')).toBeNull()
		expect(r.byTestId('plan-upgrade-pay')).toBeNull()
		expect(r.byTestId('plan-upgrade-confirm')).not.toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Downgrade refused"`, async () => {
		const r = await render(
			plan('arena', { periodEndTime: PERIOD_END }),
			'plan',
			40,
		)
		await r.tap(r.action('hall'))
		r.store.setTierError = new Error('refused')

		await r.tap(r.byTestId('plan-downgrade-confirm'))

		expect(r.byTestId('plan-downgrade-sheet')).toBeNull()
		expect(r.snacks.map((s) => s.message)).toEqual([
			'プランを変更できませんでした',
		])
		await r.fixture.stop(true)
	})

	it('confirms a downgrade within the new limit with its date', async () => {
		const r = await render(
			plan('arena', { periodEndTime: PERIOD_END }),
			'plan',
			40,
		)
		await r.tap(r.action('hall'))

		expect(r.byTestId('plan-downgrade-sheet')?.textContent).toContain(
			'1月7日から HALL になります',
		)
		expect(r.byTestId('plan-downgrade-confirm')?.textContent).toBe(
			'HALL に戻す',
		)
		r.store.setTierResult = () =>
			plan('arena', { nextTier: 'hall', periodEndTime: PERIOD_END })
		await r.tap(r.byTestId('plan-downgrade-confirm'))

		expect(r.store.setTier).toHaveBeenCalledWith('hall', undefined)
		expect(r.byTestId('plan-downgrade-sheet')).toBeNull()
		expect(r.byTestId('plan-date-hall')?.textContent).toBe('1月7日から')
		// The fan is still at ARENA, so the message says from when HALL applies.
		expect(r.snacks.map((s) => s.message)).toEqual([
			'1月7日から HALL になります。それまでは今のプランのまま使えます。',
		])
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Smaller tier already scheduled"`, async () => {
		const r = await render(
			plan('arena', { nextTier: 'hall', periodEndTime: PERIOD_END }),
			'plan',
		)

		expect(r.action('hall')).toBeNull()
		expect(r.byTestId('plan-date-hall')?.textContent).toBe('1月7日から')
		expect(r.action('liveHouse')?.textContent).toBe('このプランに戻す')
		expect(r.action('arena')?.textContent).toBe('このプランを続ける')
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Downgrade beyond the new limit"`, async () => {
		const r = await render(
			plan('hall', { periodEndTime: PERIOD_END }),
			'plan',
			45,
		)

		await r.tap(r.action('liveHouse'))

		expect(r.keepRequests).toEqual([{ tier: 'liveHouse' }])
		expect(r.store.setTier).not.toHaveBeenCalled()
		expect(r.byTestId('plan-downgrade-sheet')).toBeNull()
		await r.fixture.stop(true)
	})
})
