import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { IDocumentLocation } from '../../src/adapter/browser/document-location'
import { PlanList } from '../../src/components/plan-list/plan-list'
import { StatePlaceholder } from '../../src/components/state-placeholder/state-placeholder'
import type { FollowedArtist, Hype } from '../../src/entities/follow'
import type { FollowPlan } from '../../src/entities/follow-plan'
import { PlanRoute } from '../../src/routes/plan/plan-route'
import { IAuthService } from '../../src/services/auth-service'
import { IFollowStore } from '../../src/services/follow-store'
import {
	fakePlanStore,
	fakeStripe,
	PERIOD_END,
	plan,
	planListDeps,
	snacksOf,
} from '../helpers/plan-fixture'

const SPEC = 'components/infrastructure/fan/web/route/plan'
const LIST = 'components/infrastructure/fan/web/global/plan-list'

/**
 * `count` follows: the first five at Away, the next ten at Nearby, then Home,
 * then Watch, so the highest hype levels are the first ones.
 */
function follows(count: number): FollowedArtist[] {
	const hypeAt = (i: number): Hype =>
		i < 5 ? 'away' : i < 15 ? 'nearby' : i < 25 ? 'home' : 'watch'
	// Listed in reverse, so the preselection has to sort by hype.
	return Array.from({ length: count }, (_, i) => ({
		artist: { id: `a${i}`, name: `Artist ${i}`, mbid: '' },
		hype: hypeAt(i),
	})).reverse()
}

async function render(
	initial: FollowPlan,
	followCount: number,
	signedIn = true,
	/** A merge of guest follows still running when the screen opens. */
	merging: {
		done: Promise<void>
		followCountAfter: number
		/** The read after the merge; by default it answers at once. */
		recount?: () => Promise<FollowedArtist[]>
	} | null = null,
) {
	const store = fakePlanStore(initial)
	const stripe = fakeStripe()
	const location = { assign: vi.fn() }
	const auth = {
		isAuthenticated: signedIn,
		signIn: vi.fn(async () => {}),
		signUp: vi.fn(async () => {}),
	}
	const fixture = await createFixture
		.html('<plan-route></plan-route>')
		.deps(
			...planListDeps(store, stripe),
			Registration.instance(IDocumentLocation, location),
			Registration.instance(IAuthService, auth),
			Registration.instance(IFollowStore, {
				guestMergeInProgress: merging?.done ?? null,
				listFollowed: merging
					? vi
							.fn(async () => follows(merging.followCountAfter))
							.mockResolvedValueOnce(follows(followCount))
							.mockImplementationOnce(
								merging.recount ??
									(async () => follows(merging.followCountAfter)),
							)
					: vi.fn(async () => follows(followCount)),
			}),
			StatePlaceholder,
			PlanList,
			PlanRoute,
		)
		.build().started
	const host = fixture.appHost
	const vm = CustomElement.for<PlanRoute>(
		host.querySelector('plan-route') as HTMLElement,
	).viewModel
	const snacks = snacksOf(fixture.container)
	const settle = async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	// The router calls `loading` when the route opens.
	vm.loading()
	await settle()
	const q = (id: string) =>
		host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
	const tap = async (el: HTMLElement | null) => {
		el?.click()
		await settle()
	}
	const options = () => [
		...host.querySelectorAll<HTMLInputElement>(
			'[data-testid="plan-keep-option"]',
		),
	]
	const selectedIds = () =>
		options()
			.filter((o) => o.checked)
			.map((o) => o.dataset.artistId)
	return {
		fixture,
		host,
		vm,
		store,
		auth,
		location,
		snacks,
		q,
		tap,
		options,
		selectedIds,
	}
}

describe('PlanRoute', () => {
	it('counts the guest follows again once their merge is through', async () => {
		let finish = (): void => {}
		const done = new Promise<void>((resolve) => {
			finish = resolve
		})
		const r = await render(plan('liveHouse'), 1, true, {
			done,
			followCountAfter: 20,
		})
		// The plans do not wait for the merge.
		expect(r.q('plan-usage')?.textContent).toContain('フォロー中 1 / 30組')

		finish()
		await done
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()

		expect(r.q('plan-usage')?.textContent).toContain('フォロー中 20 / 30組')
		await r.fixture.stop(true)
	})

	it('keeps the plan it shows when the count after the merge cannot be read', async () => {
		const r = await render(plan('liveHouse'), 1, true, {
			done: Promise.resolve(),
			followCountAfter: 20,
			recount: async () => {
				throw new ConnectError('down', Code.Unavailable)
			},
		})

		expect(r.q('plan-usage')?.textContent).toContain('フォロー中 1 / 30組')
		await r.fixture.stop(true)
	})

	it('drops a count after the merge that answers after a newer load', async () => {
		let answer: (follows: FollowedArtist[]) => void = () => {}
		const r = await render(plan('liveHouse'), 1, true, {
			done: Promise.resolve(),
			followCountAfter: 20,
			recount: () =>
				new Promise((resolve) => {
					answer = resolve
				}),
		})
		await r.vm.load()
		await tasksSettled()

		answer(follows(5))
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()

		expect(r.q('plan-usage')?.textContent).toContain('フォロー中 20 / 30組')
		await r.fixture.stop(true)
	})

	it('asks a sign-up started here to come back here', async () => {
		const r = await render(plan('liveHouse'), 0, false)

		await r.tap(r.q('plan-sign-up'))

		expect(r.auth.signUp).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ returnTo: '/settings/plan' }),
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "LIVE HOUSE fan with 28 follows"`, async () => {
		const r = await render(plan('liveHouse'), 28)

		expect(r.q('plan-usage')?.textContent).toContain('フォロー中 28 / 30組')
		const bar = r.host.querySelector('[role="meter"]')
		expect(bar?.getAttribute('aria-valuenow')).toBe('28')
		expect(bar?.getAttribute('aria-valuemax')).toBe('30')
		expect(r.q('plan-explanation')?.textContent).toBe(
			'Liverty Music は、フォロー中のアーティストの公式サイトやチケット情報を定期的にチェックして、新しいライブを探しています。フォローが増えるほどチェックする量も増えるため、31組目からは有料プランになります。',
		)
		expect(r.q('plan-list')).not.toBeNull()
		expect(r.q('plan-billing')).toBeNull()
		expect(r.host.textContent).not.toMatch(/\bAI\b/)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Paying fan opens the billing page"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 40)

		expect(r.q('plan-billing')?.textContent).toBe('お支払い方法と領収書')
		await r.tap(r.q('plan-billing'))

		expect(r.store.openBillingPage).toHaveBeenCalled()
		expect(r.location.assign).toHaveBeenCalledWith(
			'https://billing.example/session',
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan back on LIVE HOUSE reads past receipts"`, async () => {
		const r = await render(
			plan('liveHouse', { billingPageAvailable: true }),
			28,
		)

		await r.tap(r.q('plan-billing'))

		expect(r.location.assign).toHaveBeenCalledWith(
			'https://billing.example/session',
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Return to LIVE HOUSE scheduled with 45 follows"`, async () => {
		const r = await render(
			plan('hall', { nextTier: 'liveHouse', periodEndTime: PERIOD_END }),
			45,
		)

		const notice = r.q('plan-scheduled-notice')
		expect(notice?.textContent).toContain('1月7日から LIVE HOUSE になります')
		expect(notice?.textContent).toContain(
			'1月7日までに選ばなかった場合は、Hype の高い順に30組を残します。',
		)
		expect(r.q('plan-scheduled-pick')?.textContent).toBe(
			'残すアーティストを選ぶ',
		)
		await r.fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/plan "Money texts of a failed renewal are polite"
	it(`@spec ${SPEC} "Renewal failed"`, async () => {
		const r = await render(
			plan('hall', { status: 'paymentFailed', periodEndTime: PERIOD_END }),
			40,
		)

		expect(r.q('plan-failed-notice')?.textContent).toContain(
			'お支払いを確認できませんでした。カードを更新しないと LIVE HOUSE に戻り、30組を超えた分のフォローが外れます。',
		)
		expect(r.q('plan-failed-update-card')?.textContent).toBe('カードを更新する')
		expect(r.q('plan-failed-pick')).not.toBeNull()
		await r.tap(r.q('plan-failed-update-card'))
		expect(r.location.assign).toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/plan "Money texts of a failed renewal are polite"
	it(`@spec ${SPEC} "Picker after a failed renewal"`, async () => {
		const r = await render(
			plan('hall', { status: 'paymentFailed', periodEndTime: PERIOD_END }),
			40,
		)

		await r.tap(r.q('plan-failed-pick'))

		// No date: nobody knows when the retries of the payment give up.
		expect(r.q('plan-keep-intro')?.textContent).toBe(
			'LIVE HOUSE に戻ると30組までになります。フォローを続けるアーティストを選んでください。',
		)
		expect(r.q('plan-keep-picker')?.textContent).toContain(
			'選ばずに LIVE HOUSE に戻った場合は、Hype の高い順に30組を残し、残りのフォローを外します。',
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Picker opens preselected"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 45)

		// Choosing LIVE HOUSE with 45 follows opens the picker.
		await r.tap(r.q('plan-action-liveHouse'))

		expect(r.q('plan-keep-picker')).not.toBeNull()
		expect(r.q('plan-keep-intro')?.textContent).toBe(
			'1月7日から30組までになります。フォローを続けるアーティストを選んでください。',
		)
		expect(r.options()).toHaveLength(45)
		expect(r.q('plan-keep-counter')?.textContent).toBe('選択中 30 / 30組')
		// The 30 with the highest hype levels: the 25 at Away, Nearby and Home
		// (a0 to a24), then 5 at Watch in list order (a44 to a40).
		expect(new Set(r.selectedIds())).toEqual(
			new Set([
				...Array.from({ length: 25 }, (_, i) => `a${i}`),
				...['a44', 'a43', 'a42', 'a41', 'a40'],
			]),
		)
		await r.fixture.stop(true)
	})

	it('opens the picker with the earlier picks selected', async () => {
		const picks = Array.from({ length: 30 }, (_, i) => `a${i + 15}`)
		const r = await render(
			plan('hall', {
				nextTier: 'liveHouse',
				periodEndTime: PERIOD_END,
				keptArtistIds: picks,
			}),
			45,
		)
		await r.tap(r.q('plan-scheduled-pick'))

		expect(new Set(r.selectedIds())).toEqual(new Set(picks))
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Too many selected"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 45)
		await r.tap(r.q('plan-action-liveHouse'))

		const unselected = r.options().filter((o) => !o.checked)
		for (const option of unselected.slice(0, 2)) await r.tap(option)

		expect(r.q('plan-keep-counter')?.textContent).toBe('選択中 32 / 30組')
		expect(
			(r.q('plan-keep-confirm') as HTMLButtonElement | null)?.disabled,
		).toBe(true)
		expect(r.q('plan-keep-over')?.textContent).toBe(
			'あと2組、選択を外してください。',
		)
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Picking after a failed payment"`, async () => {
		const r = await render(
			plan('hall', { status: 'paymentFailed', periodEndTime: PERIOD_END }),
			45,
		)
		await r.tap(r.q('plan-failed-pick'))

		expect(r.q('plan-keep-confirm')?.textContent).toBe('この30組を残す')
		await r.tap(r.q('plan-keep-confirm'))

		expect(r.store.setKeptArtists).toHaveBeenCalledOnce()
		expect(r.store.setKeptArtists.mock.calls[0][0]).toHaveLength(30)
		expect(r.store.setTier).not.toHaveBeenCalled()
		expect(r.q('plan-keep-picker')).toBeNull()
		await r.fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan confirms 30"`, async () => {
		const r = await render(plan('hall', { periodEndTime: PERIOD_END }), 45)
		await r.tap(r.q('plan-action-liveHouse'))
		expect(r.q('plan-keep-confirm')?.textContent).toBe(
			'この30組を残して LIVE HOUSE に戻す',
		)
		r.store.setTierResult = (tier) =>
			plan('hall', { nextTier: tier, periodEndTime: PERIOD_END })

		await r.tap(r.q('plan-keep-confirm'))

		// The picks first, then the tier.
		const keptOrder = r.store.setKeptArtists.mock.invocationCallOrder[0]
		const tierOrder = r.store.setTier.mock.invocationCallOrder[0]
		expect(keptOrder).toBeLessThan(tierOrder)
		expect(r.store.setTier).toHaveBeenCalledWith('liveHouse')
		expect(r.q('plan-keep-picker')).toBeNull()
		expect(r.q('plan-scheduled-notice')?.textContent).toContain(
			'1月7日から LIVE HOUSE になります',
		)
		expect(r.snacks.map((s) => s.message)).toEqual([
			'1月7日から LIVE HOUSE になります。それまでは今のプランのまま使えます。',
		])
		await r.fixture.stop(true)
	})

	it(`@spec ${LIST} "Downgrade within the new limit"`, async () => {
		const r = await render(plan('arena', { periodEndTime: PERIOD_END }), 40)
		await r.tap(r.q('plan-action-hall'))
		r.store.setTierResult = (tier) =>
			plan('arena', { nextTier: tier, periodEndTime: PERIOD_END })

		await r.tap(r.q('plan-downgrade-confirm'))

		expect(r.store.setTier).toHaveBeenCalledWith('hall', undefined)
		expect(r.q('plan-scheduled-notice')?.textContent).toContain(
			'1月7日から HALL になります',
		)
		// 40 fit in HALL: no picks are asked for.
		expect(r.q('plan-scheduled-pick')).toBeNull()
		await r.fixture.stop(true)
	})

	// Every move to a tier that allows fewer artists than the fan follows.
	it.each([
		['HALL', 'hall', undefined, 45, 'liveHouse', 'LIVE HOUSE', 30],
		['ARENA', 'arena', undefined, 80, 'hall', 'HALL', 50],
		['ARENA', 'arena', undefined, 80, 'liveHouse', 'LIVE HOUSE', 30],
		[
			'ARENA moving to HALL',
			'arena',
			'hall',
			80,
			'liveHouse',
			'LIVE HOUSE',
			30,
		],
		['ARENA ending', 'arena', 'liveHouse', 80, 'hall', 'HALL', 50],
	] as const)(
		'%s with too many follows picks the ones to keep, then schedules %5$s',
		async (_, tier, nextTier, count, to, label, limit) => {
			const r = await render(
				plan(tier, { nextTier, periodEndTime: PERIOD_END }),
				count,
			)
			r.store.setTierResult = () =>
				plan(tier, { nextTier: to, periodEndTime: PERIOD_END })

			await r.tap(r.q(`plan-action-${to}`))

			expect(r.q('plan-keep-counter')?.textContent).toBe(
				`選択中 ${limit} / ${limit}組`,
			)
			expect(r.q('plan-keep-confirm')?.textContent).toBe(
				`この${limit}組を残して ${label} に戻す`,
			)
			expect(r.store.setTier).not.toHaveBeenCalled()

			await r.tap(r.q('plan-keep-confirm'))

			expect(r.store.setKeptArtists).toHaveBeenCalledOnce()
			expect(r.store.setKeptArtists.mock.calls[0][0]).toHaveLength(limit)
			expect(r.store.setTier).toHaveBeenCalledExactlyOnceWith(to)
			expect(r.store.subscribe).not.toHaveBeenCalled()
			expect(r.snacks.map((s) => s.message)).toEqual([
				`1月7日から ${label} になります。それまでは今のプランのまま使えます。`,
			])
			expect(r.q('plan-scheduled-notice')?.textContent).toContain(
				`1月7日から ${label} になります`,
			)
			expect(r.host.textContent).not.toContain('{{')
			await r.fixture.stop(true)
		},
	)

	it('leaves the plan as it was when going back from the keep picker', async () => {
		const r = await render(plan('arena', { periodEndTime: PERIOD_END }), 80)
		await r.tap(r.q('plan-action-hall'))

		await r.tap(r.q('plan-keep-back'))

		expect(r.q('plan-keep-picker')).toBeNull()
		expect(r.store.setKeptArtists).not.toHaveBeenCalled()
		expect(r.store.setTier).not.toHaveBeenCalled()
		await r.fixture.stop(true)
	})

	it('invites a guest to sign in instead of showing the plans', async () => {
		const r = await render(plan('liveHouse'), 0, false)

		expect(r.q('plan-guest')).not.toBeNull()
		expect(r.q('plan-list')).toBeNull()
		await r.tap(r.q('plan-sign-in'))
		expect(r.auth.signIn).toHaveBeenCalledWith(
			expect.objectContaining({ source: 'plan' }),
		)
		await r.fixture.stop(true)
	})
})
