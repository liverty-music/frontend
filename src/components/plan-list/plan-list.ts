import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import type {
	Stripe,
	StripeElements,
	StripePaymentElement,
} from '@stripe/stripe-js'
import {
	BindingMode,
	bindable,
	IEventAggregator,
	ILogger,
	INode,
	resolve,
} from 'aurelia'
import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IDocumentLocation } from '../../adapter/browser/document-location'
import {
	AlreadyPayingError,
	QuoteExpiredError,
	TierChangeRefusedError,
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
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { tierProperty } from '../../lib/analytics/follow-properties'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import {
	IStripeService,
	type PaymentErrorKey,
} from '../../services/stripe-service'
import { currentLanguage } from '../../util/change-locale'
import { formatPlanDate } from '../../util/plan-date'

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
export type PlanSheet = 'pay' | 'upgrade' | 'downgrade' | null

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
 * 特商法 final confirmation, with the Payment Element), the upgrade
 * confirmation and the downgrade confirmation. It tells its host:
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
	public errorKey: PaymentErrorKey | null = null
	public upgradeRefused = false
	/** The upgrade's amounts; null until they are read. */
	public quote: FollowPlanQuote | null = null
	public quoteFailed = false
	/** The amounts were read again because the confirmed ones had expired. */
	public quoteUpdated = false
	/** Counts the reads, so a late answer for a closed sheet is dropped. */
	private quoteRequest = 0
	public paymentReady = false
	/** Bound via `ref`: where the Payment Element mounts. */
	public paymentElementHost?: HTMLElement

	private readonly logger = resolve(ILogger).scopeTo('PlanList')
	private readonly analytics = resolve(IAnalyticsService)
	private readonly store = resolve(IFollowPlanStore)
	private readonly stripe = resolve(IStripeService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly router = resolve(IRouter)
	private readonly element = resolve(INode) as HTMLElement
	private readonly location = resolve(IDocumentLocation)
	private readonly config = resolve(IAppConfig)

	/**
	 * False in production while the publishable key is a test key: a test
	 * card would buy a paid plan for nothing. The switch to the live key puts
	 * the plans on sale.
	 */
	public readonly paidPlansOnSale = !(
		this.config.environment === 'prod' &&
		this.config.stripePublishableKey?.startsWith('pk_test_')
	)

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
		return (monthly * 12).toLocaleString('en-US')
	}

	/** Today's charge and the next one, as the upgrade confirmation reads. */
	public get chargeLabel(): string {
		return this.quote?.chargeAmountYen.toLocaleString('en-US') ?? ''
	}

	public get nextChargeLabel(): string {
		return this.quote?.nextChargeAmountYen.toLocaleString('en-US') ?? ''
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
		this.upgradeRefused = false
		if (row.action === 'continue') {
			await this.changeTier(tier)
			return
		}
		if (tierRank(tier) > tierRank(plan.tier)) {
			// A payment went through and its plan has not shown yet: do not ask
			// for a second one.
			if (plan.tier === 'liveHouse' && this.store.paymentPending) {
				this.ea.publish(new Snack(this.i18n.tr('planList.pay.pending'), 'info'))
				return
			}
			if (plan.tier === 'liveHouse') await this.openPayment(tier)
			else await this.openUpgrade(tier)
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

	/** Pay for the first paid tier with the card in the payment sheet. */
	public async pay(): Promise<void> {
		const tier = this.target
		if (!tier || !this.stripeHandles || this.busy) return
		this.busy = true
		this.errorKey = null
		try {
			const { stripe, elements } = this.stripeHandles
			let result: Awaited<ReturnType<typeof this.stripe.confirmPlanPayment>>
			try {
				result = await this.stripe.confirmPlanPayment(stripe, elements)
			} catch (err) {
				this.logger.warn('Confirming the plan payment failed', {
					tier,
					error: err,
				})
				this.errorKey = 'payment.error.failed'
				return
			}
			if (result.errorKey) {
				this.errorKey = result.errorKey
				return
			}
			await this.awaitPaidTier(tier)
		} finally {
			this.busy = false
		}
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

	/** Open the billing page to update the card. */
	public async openBillingPage(): Promise<void> {
		try {
			this.location.assign(await this.store.openBillingPage())
		} catch (err) {
			this.logger.warn('Opening the billing page failed', { error: err })
			this.ea.publish(
				new Snack(this.i18n.tr('planList.billingFailed'), 'error'),
			)
		}
	}

	public async openLegal(path: string): Promise<void> {
		// Leaving the screen mid-request would drop its result.
		if (this.busy) return
		await this.router.load(path)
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
			this.quoteFailed = true
		}
	}

	private async openPayment(tier: FollowPlanTier): Promise<void> {
		this.sheet = 'pay'
		this.paymentReady = false
		this.busy = true
		try {
			const secret = await this.store.subscribe(tier)
			this.stripeHandles = await this.stripe.createElements(secret)
			if (!this.stripeHandles || !this.paymentElementHost) {
				this.errorKey = 'payment.error.failed'
				return
			}
			this.paymentElement = this.stripeHandles.elements.create('payment')
			this.paymentElement.mount(this.paymentElementHost)
			this.paymentReady = true
		} catch (err) {
			// The fan already paid and the server has not heard yet: wait for
			// the paid tier as after a payment, without asking for another.
			// The paid tier may be the other one: wait for whichever shows.
			if (err instanceof AlreadyPayingError) {
				await this.awaitPaidTier(null)
				return
			}
			this.logger.warn('Starting the plan payment failed', { tier, error: err })
			this.errorKey = 'payment.error.failed'
		} finally {
			this.busy = false
		}
	}

	private async changeTier(
		tier: FollowPlanTier,
		quoteTime?: Date,
	): Promise<void> {
		const before = this.plan?.tier
		this.busy = true
		try {
			const plan = await this.store.setTier(tier, quoteTime)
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
			// Only the upgrade sheet says the card was refused. Any other change
			// charges nothing, so a refusal there is a failed change.
			if (err instanceof TierChangeRefusedError && this.sheet === 'upgrade') {
				this.upgradeRefused = true
				return
			}
			if (err instanceof QuoteExpiredError) {
				this.quoteUpdated = true
				void this.loadQuote(tier)
				return
			}
			this.logger.warn('Changing the tier failed', { tier, error: err })
			this.sheet = null
			this.ea.publish(new Snack(this.i18n.tr('planList.changeFailed'), 'error'))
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
