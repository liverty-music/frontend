import { I18N } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { emailProblem } from '../../../shared/utils/email'
import { IEmailVerificationRpcClient } from '../../adapter/rpc/client/email-verification-client'
import {
	clearEmailVerificationResume,
	type EmailVerificationResume,
	saveEmailVerificationResume,
} from '../../adapter/storage/email-verification-storage'
import {
	EMAIL_CODE_LENGTH,
	emailCodeOf,
	type EmailVerification,
} from '../../entities/email-verification'
import type { User } from '../../entities/user'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import {
	FRESH_SIGN_IN_MAX_AGE_SEC,
	IFreshSignInService,
} from '../../services/fresh-sign-in-service'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'

/** Seconds after a code was asked for before another one can be. */
export const RESEND_WAIT_SEC = 60

/** How long the sheet shows that the address is verified before it closes. */
export const VERIFIED_SHOW_MS = 2200

/** What the sheet shows. */
export type EmailVerificationView =
	'loading' | 'loadFailed' | 'code' | 'address' | 'verified'

/**
 * Why the last code was refused. `dead`, `tooMany` and `taken` end the code:
 * only a new code or another address goes on. `failed` keeps it, to try again.
 */
export type CodeProblem = 'wrong' | 'dead' | 'tooMany' | 'taken' | 'failed'

/** Why the last request for a code sent none. */
export type SendProblem =
	'tooMany' | 'failed' | 'alreadyVerified' | 'otherAccount' | 'signInFailed'

/**
 * The email verification sheet (OpenSpec
 * `components/infrastructure/fan/web/global/email-verification-sheet`): a fan
 * confirms an address with the code from the email, or gives another address.
 * The email row of Settings opens it.
 *
 * Which step it shows comes from the server (the EmailVerification in
 * progress, the User's email), so a reload while the fan reads the email loses
 * nothing.
 */
export class EmailVerificationSheet {
	public open = false
	public view: EmailVerificationView = 'loading'

	/** The EmailVerification in progress, when the server returned one. */
	public verification: EmailVerification | null = null
	public user: User | null = null

	/** The digits in the code field. */
	public code = ''
	public confirming = false
	/** The address just verified, for the last step. */
	public verifiedAddress = ''
	public codeProblem: CodeProblem | null = null
	/** Why the last read, check of a code and send failed, when nothing else says it. */
	public loadFailure: ActionFailure | null = null
	public codeFailure: ActionFailure | null = null
	public sendFailure: ActionFailure | null = null

	/** The address typed in the address step. */
	public address = ''
	public addressSubmitted = false

	public sending = false
	public sendProblem: SendProblem | null = null
	/** A new code just went out, for the status line. */
	public resent = false
	/** Seconds left before a new code can be asked for; 0 when it can. */
	public resendIn = 0

	/** Bound via `ref`. */
	public codeInput?: HTMLInputElement
	public addressInput?: HTMLInputElement

	private readonly rpc = resolve(IEmailVerificationRpcClient)
	private readonly users = resolve(IUserStore)
	private readonly auth = resolve(IAuthService)
	private readonly freshSignIn = resolve(IFreshSignInService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('EmailVerificationSheet')

	/** Counts the openings; a late answer for an earlier one is dropped. */
	private opening = 0
	private countdown: ReturnType<typeof setInterval> | null = null
	/** The time of day from which another code may be asked for. */
	private resendAt = 0
	private closeTimer: ReturnType<typeof setTimeout> | undefined

	/** The address the code went to. */
	public get codeAddress(): string {
		return this.verification?.email ?? this.user?.email ?? ''
	}

	public get headingKey(): string {
		const changes = this.view === 'address' && this.user?.emailVerified
		return changes ? 'emailVerification.changeTitle' : 'emailVerification.title'
	}

	/** Whether the code field takes a code: not once the code has ended. */
	public get codeEnded(): boolean {
		return (
			this.codeProblem === 'dead' ||
			this.codeProblem === 'tooMany' ||
			this.codeProblem === 'taken'
		)
	}

	public get addressInvalid(): boolean {
		return this.addressSubmitted && emailProblem(this.address.trim()) !== null
	}

	public attached(): void {
		// Leaving the hosted login with the browser's back may restore this page
		// from the bfcache: the send that started the sign-in is over.
		window.addEventListener('pageshow', this.onPageShow)
	}

	public detaching(): void {
		window.removeEventListener('pageshow', this.onPageShow)
		// Leaving the screen closes the sheet with it.
		this.close()
	}

	/**
	 * Open the sheet. With `resume`, back from the sign-in the address step
	 * asked for, it opens in that step with the typed address.
	 */
	public async show(resume?: EmailVerificationResume): Promise<void> {
		const opening = ++this.opening
		clearTimeout(this.closeTimer)
		this.view = 'loading'
		this.verifiedAddress = ''
		this.verification = null
		this.user = this.users.current ?? null
		this.code = ''
		this.codeProblem = null
		this.confirming = false
		this.address = resume?.email ?? ''
		this.addressSubmitted = false
		this.sending = false
		this.sendProblem = null
		this.resent = false
		this.stopCountdown()
		this.resendIn = 0
		this.open = true
		this.analytics.capture(Events.EmailVerificationOpened, {})
		if (resume) {
			this.view = 'address'
			// Without a sign-in to send with, the fan came back without making
			// one, as when the browser's back reloads the app.
			const failure =
				resume.failure ??
				(this.freshSignIn.sessionFor('emailVerification') ? null : 'failed')
			if (failure) {
				this.sendProblem =
					failure === 'otherAccount' ? 'otherAccount' : 'signInFailed'
			}
			// Only the current address is shown from it; the step stands without.
			try {
				const user = await this.users.refresh()
				if (this.opening === opening) this.user = user ?? null
			} catch (err) {
				this.logger.warn('Failed to read the User', { error: err })
			}
			return
		}
		await this.load()
	}

	/**
	 * Show the step the fan is at: the code step for an EmailVerification in
	 * progress; without one, a code is sent to an unverified email, and a
	 * verified one gets the address step.
	 */
	public async load(): Promise<void> {
		const opening = this.opening
		this.view = 'loading'
		let user: User | undefined
		let verification: EmailVerification | undefined
		try {
			user = await this.users.refresh()
			verification = await this.rpc.get()
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to read the verification', { code: err.code })
			if (this.opening === opening) this.showLoadFailed(err)
			return
		}
		if (this.opening !== opening) return
		if (!user) {
			this.showLoadFailed()
			return
		}
		this.user = user
		if (verification) {
			this.showCode(verification, false)
		} else if (user.emailVerified) {
			this.view = 'address'
		} else {
			await this.sendFirstCode(opening)
		}
	}

	private showLoadFailed(err?: unknown): void {
		this.loadFailure = actionFailure('emailVerification.loadFailed', err)
		this.view = 'loadFailed'
	}

	/** The retry after a failed read. */
	public async reload(): Promise<void> {
		const opening = this.opening
		await this.load()
		// Closed and opened again meanwhile: this opening was not tapped.
		if (this.opening === opening) await this.focusStepField()
	}

	/**
	 * A tap that leads to typing moves the focus to the step's field: the tapped
	 * button is removed or disabled, and would leave the focus outside the sheet.
	 * Opening the sheet focuses no field, so no keyboard covers it.
	 */
	private async focusStepField(): Promise<void> {
		await tasksSettled()
		if (this.view === 'code') this.codeInput?.focus()
		else if (this.view === 'address') this.addressInput?.focus()
	}

	private async sendFirstCode(opening: number): Promise<void> {
		try {
			const verification = await this.rpc.create()
			if (this.opening === opening) this.showCode(verification, true)
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to send a code', { code: err.code })
			if (this.opening !== opening) return
			if (err.code === Code.FailedPrecondition) {
				await this.showVerifiedElsewhere(opening, 'loading')
			} else if (err.code === Code.ResourceExhausted) {
				// A code sent earlier can still be typed.
				this.view = 'code'
				this.sendProblem = 'tooMany'
			} else {
				this.showLoadFailed(err)
			}
		}
	}

	/** `sent`: the code went out just now, not read back. */
	private showCode(verification: EmailVerification, sent: boolean): void {
		this.verification = verification
		this.code = ''
		if (this.codeInput) this.codeInput.value = ''
		this.codeProblem = null
		this.sendProblem = null
		this.view = 'code'
		this.startCountdown(verification, sent)
	}

	/** Keep only the digits, and confirm as soon as a code is complete. */
	public onCodeInput(): void {
		const input = this.codeInput
		if (!input || this.confirming) return
		const digits = emailCodeOf(input.value)
		input.value = digits
		this.code = digits
		if (this.codeProblem === 'wrong' || this.codeProblem === 'failed') {
			if (digits !== '') this.codeProblem = null
		}
		if (digits.length === EMAIL_CODE_LENGTH && !this.codeEnded) {
			void this.confirm()
		}
	}

	public async confirm(): Promise<void> {
		if (this.confirming || this.code.length !== EMAIL_CODE_LENGTH) return
		const opening = this.opening
		const verification = this.verification
		const before = this.user?.email
		this.confirming = true
		// 「もう一度確認」 goes away with the problem: the field takes its focus.
		this.codeInput?.focus()
		this.codeProblem = null
		try {
			const user = await this.users.confirmEmail(this.code)
			this.analytics.capture(Events.EmailVerificationVerified, {
				is_change:
					!!before && before.toLowerCase() !== user.email.toLowerCase(),
			})
			if (this.opening === opening) {
				this.showVerified(user.email)
			} else {
				// Closed while the code was checked: the sheet cannot say it.
				this.ea.publish(new Snack(this.i18n.tr('emailVerification.verified')))
			}
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('The code was not confirmed', { code: err.code })
			// A new code may have gone out meanwhile: the refusal is the old one's.
			if (this.opening === opening && this.verification === verification) {
				await this.refuse(err)
			}
		} finally {
			if (this.opening === opening) this.confirming = false
		}
	}

	private async refuse(err: ConnectError): Promise<void> {
		this.codeProblem = codeProblemOf(err.code)
		if (this.codeProblem === 'failed') {
			this.codeFailure = actionFailure('emailVerification.code.failed', err)
			return
		}
		this.code = ''
		if (this.codeInput) this.codeInput.value = ''
		if (this.codeProblem === 'wrong') {
			await tasksSettled()
			this.codeInput?.focus()
		}
	}

	private refuseSend(problem: SendProblem, err: unknown): void {
		this.sendProblem = problem
		this.sendFailure = actionFailure('emailVerification.send.failed', err)
	}

	/** Another code to the same address, the User's email or a new one. */
	public async resend(): Promise<void> {
		if (this.sending || this.resendIn > 0) return
		const opening = this.opening
		this.sending = true
		this.sendProblem = null
		this.resent = false
		try {
			const verification = await this.rpc.create()
			// The fan may have moved on to another address meanwhile.
			if (this.opening !== opening || this.view !== 'code') return
			this.showCode(verification, true)
			this.resent = true
			await this.focusStepField()
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to send a new code', { code: err.code })
			if (this.opening !== opening || this.view !== 'code') return
			if (err.code === Code.FailedPrecondition) {
				await this.showVerifiedElsewhere(opening, 'code')
				return
			}
			this.refuseSend(
				err.code === Code.ResourceExhausted ? 'tooMany' : 'failed',
				err,
			)
		} finally {
			if (this.opening === opening) this.sending = false
		}
	}

	/**
	 * A code was refused because the address is the User's email and already
	 * verified: it was done on another device. `view` is the view that asked; a
	 * fan who left it meanwhile is not taken back.
	 */
	private async showVerifiedElsewhere(
		opening: number,
		view: 'loading' | 'code',
	): Promise<void> {
		const email = await this.readVerifiedEmail()
		if (this.opening === opening && this.view === view) this.showVerified(email)
	}

	/** Say in the sheet that the address is verified, then close it. */
	private showVerified(email: string): void {
		const opening = this.opening
		this.verifiedAddress = email
		this.view = 'verified'
		this.stopCountdown()
		// The keyboard would cover the sheet.
		this.codeInput?.blur()
		this.closeTimer = setTimeout(() => {
			if (this.opening === opening) this.end()
		}, VERIFIED_SHOW_MS)
	}

	/**
	 * The User's email, read again: another device verified it, and may have
	 * changed it, so the address the sheet held is not named. The read also
	 * makes the screen behind the sheet show it as verified. Empty when it
	 * cannot be read.
	 */
	private async readVerifiedEmail(): Promise<string> {
		try {
			return (await this.users.refresh())?.email ?? ''
		} catch (err) {
			// The screens read the User again on their own when they open.
			this.logger.warn('Failed to read the User', { error: err })
			return ''
		}
	}

	public toAddressStep(): void {
		this.view = 'address'
		this.address = ''
		this.addressSubmitted = false
		this.sendProblem = null
		this.resent = false
		void this.focusStepField()
	}

	/**
	 * Send a code to the typed address. It takes a sign-in made within the last
	 * 5 minutes; an older one sends the fan to sign in again first, and the app
	 * opens this step again with the address.
	 */
	public async sendToAddress(): Promise<void> {
		if (this.sending) return
		this.addressSubmitted = true
		if (this.addressInvalid) return
		const opening = this.opening
		const email = this.address.trim()
		this.sending = true
		this.sendProblem = null
		try {
			const fresh = this.freshSignInToken()
			const idToken = fresh ?? this.recentSignInToken()
			if (!idToken) {
				await this.signInAgain(email)
				return
			}
			try {
				const verification = await this.rpc.create({ email, idToken })
				if (this.opening === opening) {
					this.showCode(verification, true)
					await this.focusStepField()
				}
			} catch (err) {
				if (!(err instanceof ConnectError)) throw err
				this.logger.warn('Failed to send a code to the address', {
					code: err.code,
				})
				// A refused proof is of no more use; after any other failure it
				// serves the next send.
				if (err.code === Code.PermissionDenied) this.freshSignIn.discard()
				if (this.opening !== opening) return
				// The server counts the sign-in as too old: ask for a new one. A
				// refused new one is a failure, not another redirect.
				if (err.code === Code.PermissionDenied && !fresh) {
					await this.signInAgain(email)
					return
				}
				this.refuseSend(sendProblemOf(err.code), err)
			}
		} finally {
			if (this.opening === opening) this.sending = false
		}
	}

	/** The ID token of the sign-in the sheet asked for, while it is recent. */
	private freshSignInToken(): string | null {
		const session = this.freshSignIn.sessionFor('emailVerification')
		// Not by `auth_time`: a device whose clock is ahead of the server's
		// would find the sign-in it has just made too old, and ask again forever.
		return session && isRecent(session.receivedAt / 1000)
			? session.idToken
			: null
	}

	/** The session's ID token, when its sign-in is recent enough to prove one. */
	private recentSignInToken(): string | null {
		const user = this.auth.user
		return user?.id_token && isRecent(user.profile.auth_time)
			? user.id_token
			: null
	}

	private async signInAgain(email: string): Promise<void> {
		saveEmailVerificationResume({ email })
		try {
			await this.freshSignIn.start('emailVerification', {
				loginHint: this.user?.email,
				uiLocales: currentLanguage(this.i18n),
			})
		} catch (err) {
			this.logger.warn('Failed to start the fresh sign-in', { error: err })
			clearEmailVerificationResume()
			this.refuseSend('failed', err)
		}
	}

	private readonly onPageShow = (event: PageTransitionEvent): void => {
		if (!event.persisted || !this.sending) return
		// The fan came back without signing in: nothing is left to open again.
		clearEmailVerificationResume()
		this.sending = false
		this.sendProblem = 'signInFailed'
	}

	/** A dismiss or a screen change. */
	public close(): void {
		if (!this.open) return
		// Closed early from the last step: the address is verified already.
		if (this.view === 'verified') {
			this.end()
			return
		}
		this.analytics.capture(Events.EmailVerificationDismissed, {
			step: this.view === 'address' ? 'address' : 'code',
		})
		clearEmailVerificationResume()
		this.end()
	}

	private end(): void {
		// The proof of the fresh sign-in never outlives the sheet.
		this.freshSignIn.discard()
		this.opening++
		clearTimeout(this.closeTimer)
		this.open = false
		this.stopCountdown()
	}

	/**
	 * Wait before another code. The server's create time and the device's
	 * clock may be minutes apart, so the wait runs on the device's clock: the
	 * whole of it after a send, and for an EmailVerification read back what is
	 * left since its create time, never more than the whole.
	 */
	private startCountdown(verification: EmailVerification, sent: boolean): void {
		this.stopCountdown()
		const wait = RESEND_WAIT_SEC * 1000
		const age = Date.now() - verification.createTime.getTime()
		const left = sent ? wait : Math.min(wait, Math.max(0, wait - age))
		this.resendAt = Date.now() + left
		this.tick()
		if (this.resendIn > 0) {
			this.countdown = setInterval(() => this.tick(), 1000)
		}
	}

	/** Counted from a time of day, so a tab in the background stays right. */
	private tick(): void {
		this.resendIn = Math.max(0, Math.ceil((this.resendAt - Date.now()) / 1000))
		if (this.resendIn === 0) this.stopCountdown()
	}

	private stopCountdown(): void {
		if (this.countdown !== null) {
			clearInterval(this.countdown)
			this.countdown = null
		}
	}
}

/** Whether this time (seconds since the epoch) is within the sign-in age. */
function isRecent(signedInAt: unknown): boolean {
	if (typeof signedInAt !== 'number') return false
	return Date.now() / 1000 - signedInAt < FRESH_SIGN_IN_MAX_AGE_SEC
}

function codeProblemOf(code: Code): CodeProblem {
	switch (code) {
		case Code.InvalidArgument:
			return 'wrong'
		case Code.FailedPrecondition:
			return 'dead'
		case Code.ResourceExhausted:
			return 'tooMany'
		case Code.AlreadyExists:
			return 'taken'
		default:
			return 'failed'
	}
}

function sendProblemOf(code: Code): SendProblem {
	switch (code) {
		case Code.ResourceExhausted:
			return 'tooMany'
		case Code.FailedPrecondition:
			return 'alreadyVerified'
		default:
			return 'failed'
	}
}
