import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { vi } from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { type AppConfig, IAppConfig } from '../../src/config/app-config'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type {
	FollowPlan,
	FollowPlanQuote,
	FollowPlanTier,
} from '../../src/entities/follow-plan'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import ja from '../../src/locales/ja/translation.json'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IStripeService } from '../../src/services/stripe-service'
import { IUserStore } from '../../src/services/user-store'
import { createMockAnalytics } from './mock-analytics'
import { createMockAppConfig } from './mock-app-config'

/**
 * Shared pieces for the specs that render the plan list (the plan list, the
 * follow-limit sheet and the Plan screen): Japanese copy, a bottom sheet that
 * shows its content only while open (jsdom has no Popover API), a fake plan
 * store that keeps the plan as FollowPlanService would, and a fake Payment
 * Element.
 */

export const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template:
			'<div if.bind="open" class="sheet-stub" data-heading.bind="heading" data-dismissable.bind="dismissable"><au-slot></au-slot></div>',
		bindables: ['open', 'dismissable', 'ariaLabel', 'heading'],
	},
	class {},
)

export function jaI18n() {
	return I18nConfiguration.customize((options) => {
		options.initOptions = {
			lng: 'ja',
			resources: { ja: { translation: ja } },
			fallbackLng: 'ja',
			interpolation: { escapeValue: false },
		}
	})
}

export function plan(
	tier: FollowPlanTier,
	extra: Partial<FollowPlan> = {},
): FollowPlan {
	return {
		tier,
		status: 'active',
		keptArtistIds: [],
		billingPageAvailable: tier !== 'liveHouse',
		...extra,
	}
}

/** 2027-01-07 00:00 JST, the end of the paid period in the specs. */
export const PERIOD_END = new Date('2027-01-06T15:00:00Z')

/** The time of the quote the fake store gives. */
export const QUOTE_TIME = new Date('2026-12-22T03:04:05Z')

/**
 * A plan store that keeps `plan` like the real one: SetTier returns the plan
 * the server would (`setTierResult`), the poll after a payment shows the
 * paid tier when `paidTierShows`.
 */
export function fakePlanStore(initial: FollowPlan) {
	const store = {
		plan: initial as FollowPlan | undefined,
		followLimit: undefined as number | undefined,
		paidTierShows: true,
		paymentPending: false,
		setTierResult: null as ((tier: FollowPlanTier) => FollowPlan) | null,
		setTierError: null as Error | null,
		/** The saved card did not pay the upgrade: SetTier answers with this. */
		upgradeSecret: undefined as string | undefined,
		ensureLoaded: vi.fn(async () => store.plan),
		refresh: vi.fn(async () => store.plan),
		subscribe: vi.fn(async (_tier: FollowPlanTier) => 'pi_secret'),
		/** What the next preview returns: halfway through a HALL period. */
		quote: {
			chargeAmountYen: 200,
			nextChargeAmountYen: 700,
			nextChargeTime: PERIOD_END,
			quoteTime: QUOTE_TIME,
		} as FollowPlanQuote,
		previewError: null as Error | null,
		previewTier: vi.fn(async (_tier: FollowPlanTier) => {
			if (store.previewError) throw store.previewError
			return store.quote
		}),
		setTier: vi.fn(async (tier: FollowPlanTier, _quoteTime?: Date) => {
			if (store.setTierError) throw store.setTierError
			if (store.upgradeSecret && store.plan) {
				return { plan: store.plan, paymentSecret: store.upgradeSecret }
			}
			const next = store.setTierResult
				? store.setTierResult(tier)
				: plan(tier, { periodEndTime: PERIOD_END })
			store.plan = next
			return { plan: next }
		}),
		setKeptArtists: vi.fn(async (ids: readonly string[]) => {
			if (store.plan) store.plan = { ...store.plan, keptArtistIds: [...ids] }
		}),
		openBillingPage: vi.fn(async () => 'https://billing.example/session'),
		/** The paid tier the server reports after a payment (null: the chosen one). */
		paidTier: null as FollowPlanTier | null,
		awaitPaidTier: vi.fn(async (tier: FollowPlanTier | null) => {
			store.paymentPending = true
			if (!store.paidTierShows) return null
			store.paymentPending = false
			const shown = store.paidTier ?? tier ?? 'hall'
			store.plan = plan(shown, { periodEndTime: PERIOD_END })
			return shown
		}),
	}
	return store
}

export function fakeStripe() {
	const paymentElement = { mount: vi.fn(), destroy: vi.fn() }
	const createElement = vi.fn(
		(_type: string, _options?: unknown) => paymentElement,
	)
	const stripe = {
		paymentElement,
		createElement,
		/** What confirming the payment returns: `{}` succeeds. */
		confirmResult: {} as { errorKey?: string },
		/** What checking the card details returns: `{}` accepts them. */
		submitResult: {} as { errorKey?: string },
		/** What the saved card's waiting payment returns: `{}` succeeds. */
		savedCardResult: {} as { errorKey?: string },
		createPlanElements: vi.fn(async (_amountYen: number) => ({
			stripe: {},
			elements: { create: createElement },
		})),
		submitCardForm: vi.fn(async () => stripe.submitResult),
		confirmPlanPayment: vi.fn(async () => stripe.confirmResult),
		completeSavedCardPayment: vi.fn(
			async (_secret: string) => stripe.savedCardResult,
		),
	}
	return stripe
}

/** The fan's User store: a verified email, unless the spec says otherwise. */
export function fakeUsers(emailVerified = true) {
	const users = {
		current: { id: 'user-1', emailVerified },
		refresh: vi.fn(async () => users.current),
	}
	return users
}

/** The registrations the plan list needs, with fakes for the network. */
export function planListDeps(
	store: ReturnType<typeof fakePlanStore>,
	stripe: ReturnType<typeof fakeStripe>,
	router = { load: vi.fn(async () => true) },
	analytics = createMockAnalytics(),
	config: AppConfig = createMockAppConfig(),
	users = fakeUsers(),
) {
	return [
		Registration.instance(IUserStore, users),
		Registration.instance(IAppConfig, config),
		Registration.instance(IAnalyticsService, analytics),
		jaI18n(),
		BottomSheetStub,
		BusyOnClickCustomAttribute,
		Registration.instance(IFollowPlanStore, store),
		Registration.instance(IStripeService, stripe),
		Registration.instance(IRouter, router),
	]
}

/** Every Snack published on the container's event aggregator. */
export function snacksOf(container: {
	get: (key: typeof IEventAggregator) => IEventAggregator
}): Snack[] {
	const snacks: Snack[] = []
	container.get(IEventAggregator).subscribe(Snack, (s) => snacks.push(s))
	return snacks
}
