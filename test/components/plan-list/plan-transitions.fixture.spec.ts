import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { describe, expect, it } from 'vitest'

import {
	type KeepPickerRequestedDetail,
	PlanList,
	type PlanListContext,
} from '../../../src/components/plan-list/plan-list'
import {
	type FollowPlan,
	type FollowPlanTier,
	tierSpec,
} from '../../../src/entities/follow-plan'
import {
	fakePlanStore,
	fakeStripe,
	PERIOD_END,
	plan,
	planListDeps,
	QUOTE_TIME,
	snacksOf,
} from '../../helpers/plan-fixture'

/*
 * Every state a fan's plan can be in, times every tier's card: which button
 * the card has, and what tapping it does. A plan change moves money, so each
 * cell also pins what is NOT called.
 */

const TIERS: readonly FollowPlanTier[] = ['liveHouse', 'hall', 'arena']

/** What a tier's card offers, and what tapping it does. */
type Cell =
	/** No button. */
	| 'none'
	/** このプランにする: the payment sheet of a first paid tier. */
	| 'pay'
	/** このプランにする: the upgrade confirmation, charged to the saved card. */
	| 'upgrade'
	/** このプランに戻す: the downgrade confirmation, or the keep picker. */
	| 'back'
	/** このプランを続ける: withdraws the scheduled change at once. */
	| 'continue'

interface State {
	readonly name: string
	readonly plan: FollowPlan
	readonly cells: Record<FollowPlanTier, Cell>
}

const paid = (tier: FollowPlanTier, extra: Partial<FollowPlan> = {}) =>
	plan(tier, { periodEndTime: PERIOD_END, ...extra })

const BASE_STATES: readonly State[] = [
	{
		name: 'LIVE HOUSE',
		plan: plan('liveHouse'),
		cells: { liveHouse: 'none', hall: 'pay', arena: 'pay' },
	},
	{
		name: 'HALL',
		plan: paid('hall'),
		cells: { liveHouse: 'back', hall: 'none', arena: 'upgrade' },
	},
	{
		name: 'HALL ending',
		plan: paid('hall', { nextTier: 'liveHouse' }),
		cells: { liveHouse: 'none', hall: 'continue', arena: 'upgrade' },
	},
	{
		name: 'ARENA',
		plan: paid('arena'),
		cells: { liveHouse: 'back', hall: 'back', arena: 'none' },
	},
	{
		name: 'ARENA moving to HALL',
		plan: paid('arena', { nextTier: 'hall' }),
		cells: { liveHouse: 'back', hall: 'none', arena: 'continue' },
	},
	{
		name: 'ARENA ending',
		plan: paid('arena', { nextTier: 'liveHouse' }),
		cells: { liveHouse: 'none', hall: 'back', arena: 'continue' },
	},
]

/** A failed renewal changes none of the buttons of a paid plan. */
const STATES: readonly State[] = [
	...BASE_STATES,
	...BASE_STATES.filter((s) => s.plan.tier !== 'liveHouse').map((s) => ({
		...s,
		name: `${s.name}, renewal failed`,
		plan: { ...s.plan, status: 'paymentFailed' as const },
	})),
]

const LABELS: Record<Exclude<Cell, 'none'>, string> = {
	pay: 'このプランにする',
	upgrade: 'このプランにする',
	back: 'このプランに戻す',
	continue: 'このプランを続ける',
}

const cellsOf = (...kinds: Cell[]) =>
	STATES.flatMap((state) =>
		TIERS.filter((tier) => kinds.includes(state.cells[tier])).map(
			(tier) => [state.name, tierSpec(tier).label, state, tier] as const,
		),
	)

async function render(
	state: State,
	followCount = 0,
	context: PlanListContext = 'plan',
) {
	const store = fakePlanStore(state.plan)
	const stripe = fakeStripe()
	const keepRequests: KeepPickerRequestedDetail[] = []
	const fixture = await createFixture(
		`<plan-list context.bind="context" plan.bind="store.plan" follow-count.bind="followCount"
			keep-picker-requested.trigger="keep($event.detail)"></plan-list>`,
		class Host {
			public store = store
			public context = context
			public followCount = followCount
			public keep(detail: KeepPickerRequestedDetail) {
				keepRequests.push(detail)
			}
		},
		[...planListDeps(store, stripe), PlanList],
	).started
	const snacks = snacksOf(fixture.container)
	const q = (id: string) =>
		fixture.appHost.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
	const tap = async (id: string) => {
		const el = q(id)
		expect(el, id).not.toBeNull()
		el?.click()
		await tasksSettled()
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	/** No text on screen has an unfilled placeholder. */
	const expectFilled = () => {
		expect(fixture.appHost.textContent).not.toContain('{{')
		for (const s of snacks) expect(s.message).not.toContain('{{')
	}
	return { fixture, store, stripe, keepRequests, snacks, q, tap, expectFilled }
}

/** The plan the server returns once `tier` is chosen from `from`. */
function serverResult(from: FollowPlan, tier: FollowPlanTier): FollowPlan {
	const bigger = tierSpec(tier).followLimit > tierSpec(from.tier).followLimit
	if (bigger || tier === from.tier) return paid(bigger ? tier : from.tier)
	return paid(from.tier, { nextTier: tier })
}

describe('plan changes: the buttons of every state', () => {
	it.each(STATES.map((s) => [s.name, s] as const))('%s', async (_, state) => {
		const r = await render(state)

		for (const tier of TIERS) {
			const cell = state.cells[tier]
			expect(r.q(`plan-action-${tier}`)?.textContent ?? null, tier).toBe(
				cell === 'none' ? null : LABELS[cell],
			)
		}
		r.expectFilled()
		await r.fixture.stop(true)
	})

	it.each(STATES.map((s) => [s.name, s] as const))(
		'%s in the follow-limit sheet offers bigger tiers only',
		async (_, state) => {
			const r = await render(state, 0, 'limit')

			for (const tier of TIERS) {
				const bigger =
					tierSpec(tier).followLimit > tierSpec(state.plan.tier).followLimit
				expect(!!r.q(`plan-action-${tier}`), tier).toBe(bigger)
			}
			await r.fixture.stop(true)
		},
	)
})

describe('plan changes: a first paid tier', () => {
	it.each(cellsOf('pay'))(
		'%s to %s asks for the card and changes no tier by itself',
		async (_, __, state, tier) => {
			const r = await render(state)

			await r.tap(`plan-action-${tier}`)

			expect(r.q('plan-pay-sheet')?.textContent).toContain(
				`月${tierSpec(tier).monthlyPriceYen}円 (税込)`,
			)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.store.setTier).not.toHaveBeenCalled()
			expect(r.stripe.confirmPlanPayment).not.toHaveBeenCalled()
			r.expectFilled()

			await r.tap('plan-pay-submit')

			expect(r.store.subscribe).toHaveBeenCalledExactlyOnceWith(tier)
			expect(r.stripe.confirmPlanPayment).toHaveBeenCalledOnce()
			expect(r.snacks.map((s) => s.message)).toEqual([
				`${tierSpec(tier).label} になりました`,
			])
			r.expectFilled()
			await r.fixture.stop(true)
		},
	)
})

describe('plan changes: upgrades', () => {
	it.each(cellsOf('upgrade'))(
		'%s to %s charges only after the fan confirms',
		async (_, label, state, tier) => {
			const r = await render(state)
			r.store.setTierResult = () => serverResult(state.plan, tier)

			await r.tap(`plan-action-${tier}`)

			expect(r.store.previewTier).toHaveBeenCalledExactlyOnceWith(tier)
			expect(r.q('plan-upgrade-today')?.textContent).toBe('200円 (税込)')
			expect(r.q('plan-upgrade-next')?.textContent).toBe(
				'1月7日に 700円 (税込)',
			)
			expect(r.q('plan-upgrade-confirm')?.textContent).toBe(`${label} にする`)
			expect(r.store.setTier).not.toHaveBeenCalled()
			r.expectFilled()

			await r.tap('plan-upgrade-confirm')

			expect(r.store.setTier).toHaveBeenCalledExactlyOnceWith(tier, QUOTE_TIME)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.q('plan-upgrade-sheet')).toBeNull()
			expect(r.snacks.map((s) => s.message)).toEqual([`${label} になりました`])
			await r.fixture.stop(true)
		},
	)

	it.each(cellsOf('upgrade'))(
		'%s to %s with a declined card changes nothing and takes another card',
		async (_, __, state, tier) => {
			const r = await render(state)
			r.store.upgradeSecret = 'pi_upgrade_secret'
			r.stripe.savedCardResult = { errorKey: 'payment.error.declined' }
			await r.tap(`plan-action-${tier}`)

			await r.tap('plan-upgrade-confirm')

			expect(r.q('plan-upgrade-error')).not.toBeNull()
			expect(r.q('plan-upgrade-pay')).not.toBeNull()
			expect(r.store.plan).toEqual(state.plan)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.snacks).toEqual([])

			await r.tap('plan-upgrade-pay')

			expect(r.stripe.confirmPlanPayment).toHaveBeenCalledOnce()
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.q('plan-upgrade-sheet')).toBeNull()
			expect(r.snacks.map((s) => s.message)).toEqual([
				`${tierSpec(tier).label} になりました`,
			])
			await r.fixture.stop(true)
		},
	)

	it.each(cellsOf('upgrade'))(
		'%s to %s, cancelled in the sheet, calls nothing',
		async (_, __, state, tier) => {
			const r = await render(state)
			await r.tap(`plan-action-${tier}`)

			r.q('plan-upgrade-confirm')
				?.parentElement?.querySelector<HTMLButtonElement>(
					'[data-variant="outlined"]',
				)
				?.click()
			await tasksSettled()

			expect(r.q('plan-upgrade-sheet')).toBeNull()
			expect(r.store.setTier).not.toHaveBeenCalled()
			expect(r.store.subscribe).not.toHaveBeenCalled()
			await r.fixture.stop(true)
		},
	)
})

describe('plan changes: smaller tiers', () => {
	it.each(cellsOf('back'))(
		'%s back to %s, within its limit, is scheduled after the fan confirms',
		async (_, label, state, tier) => {
			const r = await render(state, tierSpec(tier).followLimit)
			r.store.setTierResult = () => serverResult(state.plan, tier)

			await r.tap(`plan-action-${tier}`)

			expect(r.q('plan-downgrade-sheet')?.textContent).toContain(
				`1月7日から ${label} になります`,
			)
			expect(r.q('plan-downgrade-confirm')?.textContent).toBe(`${label} に戻す`)
			expect(r.store.setTier).not.toHaveBeenCalled()
			r.expectFilled()

			await r.tap('plan-downgrade-confirm')

			expect(r.store.setTier).toHaveBeenCalledExactlyOnceWith(tier, undefined)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.snacks.map((s) => s.message)).toEqual([
				`1月7日から ${label} になります。それまでは今のプランのまま使えます。`,
			])
			// The scheduled tier cannot be chosen a second time.
			expect(r.q(`plan-action-${tier}`)).toBeNull()
			r.expectFilled()
			await r.fixture.stop(true)
		},
	)

	it.each(cellsOf('back'))(
		'%s back to %s, over its limit, opens the keep picker and changes nothing',
		async (_, __, state, tier) => {
			const r = await render(state, tierSpec(tier).followLimit + 1)

			await r.tap(`plan-action-${tier}`)

			expect(r.keepRequests).toEqual([{ tier }])
			expect(r.q('plan-downgrade-sheet')).toBeNull()
			expect(r.store.setTier).not.toHaveBeenCalled()
			await r.fixture.stop(true)
		},
	)

	it.each(cellsOf('back'))(
		'%s back to %s that fails says so and leaves the plan',
		async (_, __, state, tier) => {
			const r = await render(state)
			r.store.setTierError = new Error('unavailable')
			await r.tap(`plan-action-${tier}`)

			await r.tap('plan-downgrade-confirm')

			expect(r.snacks.map((s) => s.message)).toEqual([
				'プランを変更できませんでした。もう一度お試しください。',
			])
			expect(r.store.plan).toEqual(state.plan)
			await r.fixture.stop(true)
		},
	)
})

describe('plan changes: keeping the current tier', () => {
	it.each(cellsOf('continue'))(
		'%s: continuing %s withdraws the scheduled change',
		async (_, __, state, tier) => {
			const r = await render(state)
			r.store.setTierResult = () => serverResult(state.plan, tier)

			await r.tap(`plan-action-${tier}`)

			expect(r.store.setTier).toHaveBeenCalledExactlyOnceWith(tier, undefined)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.q(`plan-action-${tier}`)).toBeNull()
			expect(r.snacks).toEqual([])
			r.expectFilled()
			await r.fixture.stop(true)
		},
	)
})
