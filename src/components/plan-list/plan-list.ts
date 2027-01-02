import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { Code, ConnectError } from '@connectrpc/connect'
import type {
	Stripe,
	StripeElements,
	StripePaymentElement,
} from '@stripe/stripe-js'
import {
	bindable,
	BindingMode,
	IEventAggregator,
	ILogger,
	INode,
	resolve,
} from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import {
	AlreadyPayingError,
	QuoteExpiredError,
} from '../../adapter/rpc/client/follow-plan-client'
import { IAppConfig } from '../../config/app-config'
import {
	FOLLOW_PLAN_TIERS,
	type FollowPlan,
	type FollowPlanQuote,
	type FollowPlanTier,
	type FollowPlanTierSpec,
	tierRank,
	tierSpec,
} from '../../entities/follow-plan'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { tierProperty } from '../../lib/analytics/follow-properties'
import { formatYenAmount } from '../../lib/format-currency'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import {
	CARD_FORM_OPTIONS,
	IStripeService,
	type PaymentErrorKey,
} from '../../services/stripe-service'
import { isRefusedForUnverifiedEmail } from '../../services/unverified-email'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'
import { formatPlanDate } from '../../util/plan-date'
import { isTooManyRequests } from '../../util/too-many-requests'
import { sellsPaidPlans } from './sells-paid-plans'

/** Where the list is shown: the follow-limit sheet or the Plan screen. */
export type PlanListContext = 'limit' | 'plan'

/** The button a tier's card offers. */
export type PlanAction = 'choose' | 'chooseOutlined' | 'back' | 'continue'

/** One tier's card. */
export interface PlanRow {
	readonly spec: FollowPlanTierSpec
	readonly current: boolean
	readonly action: PlanAction | null
	/** The button's variant: filled (undefined) for the suggested choice. */
	readonly variant: 'outlined' | undefined
	/** 「{date}まで」 on the current tier, 「{date}から」 on the scheduled one. */
	readonly dateKey: 'planList.until' | 'planList.from' | null
}

/** The sheet the list has open over itself. */
export type PlanSheet =
	'pay' | 'upgrade' | 'downgrade' | 'email-unverified' | null

/** Detail of `plan-changed`: the tier the fan is on now. */
export interface PlanChangedDetail {
	readonly tier: FollowPlanTier
}

/** Detail of `keep-picker-requested`: the smaller tier chosen. */
export interface KeepPickerRequestedDetail {
	readonly tier: FollowPlanTier
}

/**
 * The follow plans and the way to choose one (OpenSpec
 * `components/infrastructure/fan/web/global/plan-list`), shared by the Plan
 * screen and the follow-limit sheet; only the buttons differ by `context`.
 * While production's payment mode is test, no paid plan can be chosen.
 *
 * It holds the confirmations: the payment sheet for a first paid tier (the
 * 特商法 final confirmation, with the card form), the upgrade confirmation and
 * the downgrade confirmation. Nothing starts at the payment provider before the
 * fan taps the button that pays, and the fan completes every payment in its
 * sheet. It tells its host:
 *
 * - `plan-changed` when a bigger tier shows on the fan's plan;
 * - `keep-picker-requested` when the fan chose a smaller tier that allows
 *   fewer artists than the fan follows (the Plan screen opens the picker).
 */
export class PlanList {
	@bindable public context: PlanListContext = 'plan'
	@bindable public plan: FollowPlan | undefined
	@bindable public followCount = 0

	/**
	 * The confirmation sheet open, if any. Read by a host sheet (`sheet.from-
	 * view`) that must not be dismissed while one of these is open above it.
	 */
	@bindable({ mode: BindingMode.fromView }) public sheet: PlanSheet = null
	public target: FollowPlanTier | null = null
	/**
	 * A payment or a tier change is in flight. Read by a host sheet
	 * (`busy.from-view`) that must stay open, and keep this list, until it ends.
	 */
	@bindable({ mode: BindingMode.fromView }) public busy = false
	public errorKey:
		PaymentErrorKey | 'payment.error.notStarted' | 'common.tooMany' | null =
		null
	/**
	 * The payment confirmation secret of an upgrade the saved card did not pay:
	 * the upgrade sheet then takes another card. Null while no payment waits.
	 */
	public upgradeSecret: string | null = null
	/** The upgrade's amounts; null until they are read. */
	public quote: FollowPlanQuote | null = null
	public quoteFailed = false
	/** What the sheet says when the amounts could not be read. */
	public quoteFailedKey = ''
	/** The amounts were read again because the confirmed ones had expired. */
	public quoteUpdated = false
	/** Counts the reads, so a late answer for a closed sheet is dropped. */
	private quoteRequest = 0
	public paymentReady = false
	/** Bound via `ref`: where the card form mounts, one place in each sheet. */
	public payCardHost?: HTMLElement
	public upgradeCardHost?: HTMLElement

	private readonly logger = resolve(ILogger).scopeTo('PlanList')
	private readonly analytics = resolve(IAnalyticsService)
	private readonly store = resolve(IFollowPlanStore)
	private readonly users = resolve(IUserStore)
	private readonly stripe = resolve(IStripeService)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly i18n = resolve(I18N)
	private readonly router = resolve(IRouter)
	private readonly element = resolve(INode) as HTMLElement

	/** While false, no paid plan has a button and the list says why. */
	public readonly paidPlansOnSale = sellsPaidPlans(resolve(IAppConfig))

	private stripeHandles: { stripe: Stripe; elements: StripeElements } | null =
		null
	private paymentElement: StripePaymentElement | null = null

	public get rows(): PlanRow[] {
		const plan = this.plan
		if (!plan) return []
		const currentRank = tierRank(plan.tier)
		return FOLLOW_PLAN_TIERS.map((spec, rank) => {
			const current = rank === currentRank
			let action: PlanAction | null = null
			if (rank > currentRank) {
				// A bigger tier is always a paid one.
				if (this.paidPlansOnSale) {
					action = rank === currentRank + 1 ? 'choose' : 'chooseOutlined'
				}
			} else if (this.context === 'plan') {
				// The scheduled tier is already chosen: its card says from when.
				if (rank < currentRank) {
					if (spec.tier !== plan.nextTier) action = 'back'
				} else if (plan.nextTier) action = 'continue'
			}
			let dateKey: PlanRow['dateKey'] = null
			if (this.context === 'plan' && plan.nextTier && plan.periodEndTime) {
				if (current) dateKey = 'planList.until'
				else if (spec.tier === plan.nextTier) dateKey = 'planList.from'
			}
			const variant = action === 'choose' ? undefined : 'outlined'
			return { spec, current, action, variant, dateKey }
		})
	}

	/** The end of the paid period, as the fan reads it. */
	public get periodEndLabel(): string {
		return this.dateLabel(this.plan?.periodEndTime)
	}

	public get targetSpec(): FollowPlanTierSpec | null {
		return this.target ? tierSpec(this.target) : null
	}

	/** What a year of the chosen tier costs, as the confirmations state it. */
	public get yearlyTotal(): string {
		const monthly = this.targetSpec?.monthlyPriceYen ?? 0
		return this.yen(monthly * 12)
	}

	/** Today's charge and the next one, as the upgrade confirmation reads. */
	public get chargeLabel(): string {
		return this.quote ? this.yen(this.quote.chargeAmountYen) : ''
	}

	public get nextChargeLabel(): string {
		return this.quote ? this.yen(this.quote.nextChargeAmountYen) : ''
	}

	/** The next charge's date, from the quote that gave its amount. */
	public get nextChargeDateLabel(): string {
		return this.dateLabel(this.quote?.nextChargeTime)
	}

	/** A tier's button was tapped. */
	public async onAction(row: PlanRow): Promise<void> {
		const plan = this.plan
		if (!plan || !row.action || this.busy) return
		const tier = row.spec.tier
		this.analytics.capture(Events.FollowPlanChosen, {
			tier: tierProperty(tier),
			previous_tier: tierProperty(plan.tier),
		})
		this.target = tier
		this.discardQuote()
		this.errorKey = null
		this.upgradeSecret = null
		if (row.action === 'continue') {
			await this.changeTier(tier)
			return
		}
		if (tierRank(tier) > tierRank(plan.tier)) {
			// A payment went through and its plan has not shown yet: do not ask
			// for a second one.
			if (this.store.paymentPending) {
				this.ea.publish(new Snack(this.i18n.tr('planList.pay.pending'), 'info'))
				return
			}
			if (plan.tier !== 'liveHouse') await this.openUpgrade(tier)
			else if (this.users.current?.emailVerified === false)
				this.sheet = 'email-unverified'
			else await this.openPayment(tier)
			return
		}
		if (this.followCount > row.spec.followLimit) {
			this.element.dispatchEvent(
				new CustomEvent<KeepPickerRequestedDetail>('keep-picker-requested', {
					bubbles: true,
					detail: { tier },
				}),
			)
			return
		}
		this.sheet = 'downgrade'
	}

	/**
	 * The fan closed a sheet without finishing. A busy sheet is not dismissable
	 * (`dismissable.bind="!busy"`), so a request in flight always finishes in
	 * its sheet.
	 */
	public closeSheet(): void {
		if (this.busy) return
		this.sheet = null
		this.destroyPaymentElement()
	}

	/**
	 * Pay with the card in the open sheet's form: for the first paid tier, or
	 * for the upgrade the saved card did not pay.
	 */
	public async pay(): Promise<void> {
		const tier = this.target
		const handles = this.stripeHandles
		if (!tier || !handles || this.busy) return
		this.busy = true
		this.errorKey = null
		try {
			this.errorKey = await this.payWithForm(tier, handles)
		} catch (err) {
			// The fan already paid and the server has not heard yet: wait for the
			// paid tier as after a payment, without asking for another. The paid
			// tier may be the other one: wait for whichever shows.
			if (err instanceof AlreadyPayingError) {
				// The server answers an unverified email with the same code.
				if (await isRefusedForUnverifiedEmail(this.users, this.logger)) {
					this.destroyPaymentElement()
					this.sheet = 'email-unverified'
					return
				}
				await this.awaitPaidTier(null)
				return
			}
			this.logger.warn('Paying for the plan failed', { tier, error: err })
			this.errorKey = paymentFailureKey(err)
		} finally {
			this.busy = false
		}
	}

	/** Why the card in the form did not pay; null when it did. */
	private async payWithForm(
		tier: FollowPlanTier,
		{ stripe, elements }: { stripe: Stripe; elements: StripeElements },
	): Promise<PaymentErrorKey | null> {
		const form = await this.stripe.submitCardForm(elements)
		if (form.errorKey) return form.errorKey
		const secret = this.upgradeSecret ?? (await this.store.subscribe(tier))
		const payment = await this.stripe.confirmPlanPayment(
			stripe,
			elements,
			secret,
		)
		if (payment.errorKey) return payment.errorKey
		await this.awaitPaidTier(tier)
		return null
	}

	/** Confirm an upgrade or a downgrade in its sheet. */
	public async confirmChange(): Promise<void> {
		if (!this.target) return
		// An upgrade is confirmed only with its amounts on screen.
		if (this.sheet === 'upgrade' && !this.quote) return
		// Only an upgrade is charged, so only it carries the quote.
		await this.changeTier(
			this.target,
			this.sheet === 'upgrade' ? this.quote?.quoteTime : undefined,
		)
	}

	/** Read the upgrade's amounts again after they could not be read. */
	public async retryQuote(): Promise<void> {
		if (this.target) await this.loadQuote(this.target)
	}

	public async openLegal(path: string): Promise<void> {
		// Leaving the screen mid-request would drop its result.
		if (this.busy) return
		await this.router.load(path)
	}

	private yen(amount: number): string {
		return formatYenAmount(amount, currentLanguage(this.i18n))
	}

	private dateLabel(date: Date | undefined): string {
		return date ? formatPlanDate(date, currentLanguage(this.i18n)) : ''
	}

	private async openUpgrade(tier: FollowPlanTier): Promise<void> {
		this.sheet = 'upgrade'
		this.quoteUpdated = false
		await this.loadQuote(tier)
	}

	/** Forget the amounts, and any answer still on its way. */
	private discardQuote(): void {
		this.quoteRequest++
		this.quote = null
		this.quoteFailed = false
	}

	private async loadQuote(tier: FollowPlanTier): Promise<void> {
		this.discardQuote()
		const request = this.quoteRequest
		try {
			const quote = await this.store.previewTier(tier)
			if (request === this.quoteRequest) this.quote = quote
		} catch (err) {
			if (request !== this.quoteRequest) return
			this.logger.warn('Reading the upgrade amounts failed', {
				tier,
				error: err,
			})
			this.quoteFailedKey = isTooManyRequests(err)
				? 'common.tooMany'
				: 'planList.upgrade.quoteFailed'
			this.quoteFailed = true
		}
	}

	private async openPayment(tier: FollowPlanTier): Promise<void> {
		this.sheet = 'pay'
		this.busy = true
		try {
			await this.mountCardForm(
				tierSpec(tier).monthlyPriceYen,
				() => this.payCardHost,
			)
		} finally {
			this.busy = false
		}
	}

	/** Show the card form for the amount; it creates no payment. */
	private async mountCardForm(
		amountYen: number,
		host: () => HTMLElement | undefined,
	): Promise<void> {
		this.destroyPaymentElement()
		try {
			this.stripeHandles = await this.stripe.createPlanElements(amountYen)
		} catch (err) {
			this.logger.warn('Creating the card form failed', { error: err })
		}
		const target = host()
		if (!this.stripeHandles || !target) {
			this.errorKey = 'payment.error.failed'
			return
		}
		this.paymentElement = this.stripeHandles.elements.create(
			'payment',
			CARD_FORM_OPTIONS,
		)
		this.paymentElement.mount(target)
		this.paymentReady = true
	}

	/**
	 * The saved card did not pay the upgrade: open the card issuer's
	 * authentication when it is asked for, otherwise take another card in the
	 * same sheet for the same amount. When the outcome is not known (the network
	 * dropped), the sheet keeps its confirm button: a new SetTier voids the
	 * waiting payment, or finds the upgrade already paid.
	 */
	private async completeUpgrade(
		tier: FollowPlanTier,
		secret: string,
	): Promise<void> {
		let errorKey: PaymentErrorKey | undefined
		try {
			;({ errorKey } = await this.stripe.completeSavedCardPayment(secret))
		} catch (err) {
			this.logger.warn('Completing the upgrade payment failed', {
				tier,
				error: err,
			})
			errorKey = 'payment.error.failed'
		}
		if (!errorKey) {
			await this.awaitPaidTier(tier)
			return
		}
		this.errorKey = errorKey
		if (errorKey !== 'payment.error.declined') return
		this.upgradeSecret = secret
		await this.mountCardForm(
			this.quote?.chargeAmountYen ?? 0,
			() => this.upgradeCardHost,
		)
	}

	private async changeTier(
		tier: FollowPlanTier,
		quoteTime?: Date,
	): Promise<void> {
		const before = this.plan?.tier
		this.busy = true
		this.errorKey = null
		try {
			const { plan, paymentSecret } = await this.store.setTier(tier, quoteTime)
			if (paymentSecret) {
				await this.completeUpgrade(tier, paymentSecret)
				return
			}
			this.sheet = null
			if (!before) return
			if (tierRank(tier) > tierRank(before)) {
				if (plan.tier === tier) this.announceChanged(tier)
				else
					this.ea.publish(
						new Snack(this.i18n.tr('planList.pay.pending'), 'info'),
					)
			} else if (tier !== before) {
				// The fan stays on the current tier until the period ends, so the
				// screen alone looks unchanged: say from when the new one applies.
				this.ea.publish(
					new Snack(
						this.i18n.tr('planList.downgrade.body', {
							tier: tierSpec(tier).label,
							date: this.periodEndLabel,
						}),
						'info',
					),
				)
			}
		} catch (err) {
			if (err instanceof QuoteExpiredError) {
				this.quoteUpdated = true
				void this.loadQuote(tier)
				return
			}
			this.logger.warn('Changing the tier failed', { tier, error: err })
			this.sheet = null
			this.failureSnack.show('planList.changeFailed', err)
		} finally {
			this.busy = false
		}
	}

	/**
	 * The payment went through: wait up to 10 seconds for the paid tier (any,
	 * when null), close
	 * the sheet, and say so, or say the plan will be ready shortly.
	 */
	private async awaitPaidTier(tier: FollowPlanTier | null): Promise<void> {
		const shown = await this.store.awaitPaidTier(tier)
		this.sheet = null
		this.destroyPaymentElement()
		if (shown) {
			this.announceChanged(shown)
		} else {
			this.ea.publish(new Snack(this.i18n.tr('planList.pay.pending'), 'info'))
		}
	}

	private announceChanged(tier: FollowPlanTier): void {
		this.ea.publish(
			new Snack(
				this.i18n.tr('planList.changed', { tier: tierSpec(tier).label }),
				'info',
			),
		)
		this.element.dispatchEvent(
			new CustomEvent<PlanChangedDetail>('plan-changed', {
				bubbles: true,
				detail: { tier },
			}),
		)
	}

	private destroyPaymentElement(): void {
		this.paymentElement?.destroy()
		this.paymentElement = null
		this.stripeHandles = null
		this.paymentReady = false
	}

	public detaching(): void {
		this.destroyPaymentElement()
	}
}

/** What the payment sheet says after a failed start of the payment. */
function paymentFailureKey(
	err: unknown,
): 'common.tooMany' | 'payment.error.notStarted' | 'payment.error.failed' {
	if (isTooManyRequests(err)) return 'common.tooMany'
	// Subscribe gives up waiting for the payment provider; sent again, it
	// continues with the subscription under way.
	if (err instanceof ConnectError && err.code === Code.Unavailable) {
		return 'payment.error.notStarted'
	}
	return 'payment.error.failed'
}
