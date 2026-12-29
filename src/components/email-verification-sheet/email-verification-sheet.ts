import { I18N } from '@aurelia/i18n'
import { IRouterEvents } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { Code, ConnectError } from '@connectrpc/connect'
import {
	type IDisposable,
	IEventAggregator,
	ILogger,
	resolve,
	watch,
} from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { emailProblem } from '../../../shared/utils/email'
import { IEmailVerificationRpcClient } from '../../adapter/rpc/client/email-verification-client'
import {
	clearEmailVerificationResume,
	saveEmailVerificationResume,
} from '../../adapter/storage/email-verification-storage'
import {
	EMAIL_CODE_LENGTH,
	emailCodeOf,
	type EmailVerification,
} from '../../entities/email-verification'
import type { User } from '../../entities/user'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import {
	type EmailVerificationRequest,
	IEmailVerificationPrompt,
} from '../../services/email-verification-prompt'
import {
	FRESH_SIGN_IN_MAX_AGE_SEC,
	IFreshSignInService,
} from '../../services/fresh-sign-in-service'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'

/** Seconds after a code was asked for before another one can be. */
export const RESEND_WAIT_SEC = 60

/** What the sheet shows. */
export type EmailVerificationView =
	'loading' | 'loadFailed' | 'code' | 'address'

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
 * The app shell hosts one, and IEmailVerificationPrompt opens it.
 *
 * Which step it shows comes from the server (the EmailVerification in
 * progress, the User's email), so a reload while the fan reads the email loses
 * nothing.
 */
export class EmailVerificationSheet {
	public open = false
	public view: EmailVerificationView = 'loading'
	public source: EmailVerificationRequest['source'] = 'settings'

	/** The EmailVerification in progress, when the server returned one. */
	public verification: EmailVerification | null = null
	public user: User | null = null

	/** The digits in the code field. */
	public code = ''
	public confirming = false
	public codeProblem: CodeProblem | null = null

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

	private readonly prompt = resolve(IEmailVerificationPrompt)
	private readonly rpc = resolve(IEmailVerificationRpcClient)
	private readonly users = resolve(IUserStore)
	private readonly auth = resolve(IAuthService)
	private readonly freshSignIn = resolve(IFreshSignInService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly routerEvents = resolve(IRouterEvents)
	private readonly logger = resolve(ILogger).scopeTo('EmailVerificationSheet')

	/** The opening on screen; a late answer for an earlier one is dropped. */
	private request: EmailVerificationRequest | null = null
	private countdown: ReturnType<typeof setInterval> | null = null
	/** The time of day from which another code may be asked for. */
	private resendAt = 0
	private navigation: IDisposable | null = null

	/** The address the code went to. */
	public get codeAddress(): string {
		return this.verification?.email ?? this.user?.email ?? ''
	}

	public get headingKey(): string {
		const changes = this.view === 'address' && this.user?.emailVerified
		return changes ? 'emailVerification.changeTitle' : 'emailVerification.title'
	}

	/** The line that says why the sheet asks, or '' when the fan asked for it. */
	public get leadKey(): string {
		if (this.source === 'sign_up') return 'emailVerification.leadSignUp'
		if (this.source === 'payment') return 'emailVerification.leadPayment'
		return ''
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
		// The shell hosts the sheet above every screen: leaving the screen it
		// opened on closes it.
		this.navigation = this.routerEvents.subscribe(
			'au:router:navigation-start',
			() => {
				if (this.open) this.close()
			},
		)
		// Leaving the hosted login with the browser's back may restore this page
		// from the bfcache: the send that started the sign-in is over.
		window.addEventListener('pageshow', this.onPageShow)
		this.requestChanged()
	}

	public detaching(): void {
		this.navigation?.dispose()
		this.navigation = null
		window.removeEventListener('pageshow', this.onPageShow)
		this.stopCountdown()
	}

	@watch((vm: EmailVerificationSheet) => vm.prompt.request)
	public requestChanged(): void {
		const request = this.prompt.request
		if (request === this.request) return
		if (request) {
			void this.show(request)
			return
		}
		// Ended by something else (a sign-out, a second opening's first half).
		this.request = null
		this.open = false
		this.stopCountdown()
	}

	private async show(request: EmailVerificationRequest): Promise<void> {
		this.request = request
		this.source = request.source
		this.view = 'loading'
		this.verification = null
		this.user = this.users.current ?? null
		this.code = ''
		this.codeProblem = null
		this.confirming = false
		this.address = request.resume?.email ?? ''
		this.addressSubmitted = false
		this.sending = false
		this.sendProblem = null
		this.resent = false
		this.stopCountdown()
		this.resendIn = 0
		this.open = true
		this.analytics.capture(Events.EmailVerificationOpened, {
			source: request.source,
		})
		if (request.resume) {
			const { failure } = request.resume
			this.view = 'address'
			if (failure) {
				this.sendProblem =
					failure === 'otherAccount' ? 'otherAccount' : 'signInFailed'
			}
			// Only the current address is shown from it; the step stands without.
			try {
				const user = await this.users.refresh()
				if (this.request === request) this.user = user ?? null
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
		const request = this.request
		this.view = 'loading'
		let user: User | undefined
		let verification: EmailVerification | undefined
		try {
			user = await this.users.refresh()
			verification = await this.rpc.get()
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to read the verification', { code: err.code })
			if (this.request === request) this.view = 'loadFailed'
			return
		}
		if (this.request !== request) return
		if (!user) {
			this.view = 'loadFailed'
			return
		}
		this.user = user
		if (verification) {
			this.showCode(verification, false)
		} else if (user.emailVerified) {
			this.view = 'address'
		} else {
			await this.sendFirstCode(request)
		}
	}

	private async sendFirstCode(
		request: EmailVerificationRequest | null,
	): Promise<void> {
		try {
			const verification = await this.rpc.create()
			if (this.request === request) this.showCode(verification, true)
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to send a code', { code: err.code })
			if (this.request !== request) return
			if (err.code === Code.ResourceExhausted) {
				// A code sent earlier can still be typed.
				this.view = 'code'
				this.sendProblem = 'tooMany'
			} else {
				this.view = 'loadFailed'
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
		const request = this.request
		const before = this.user?.email
		this.confirming = true
		this.codeProblem = null
		try {
			const user = await this.users.confirmEmail(this.code)
			this.analytics.capture(Events.EmailVerificationVerified, {
				source: this.source,
				is_change:
					!!before && before.toLowerCase() !== user.email.toLowerCase(),
			})
			this.ea.publish(new Snack(this.i18n.tr('emailVerification.verified')))
			if (this.request === request) this.end('verified')
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('The code was not confirmed', { code: err.code })
			if (this.request === request) await this.refuse(err.code)
		} finally {
			if (this.request === request) this.confirming = false
		}
	}

	private async refuse(code: Code): Promise<void> {
		this.codeProblem = codeProblemOf(code)
		if (this.codeProblem === 'failed') return
		this.code = ''
		if (this.codeInput) this.codeInput.value = ''
		if (this.codeProblem === 'wrong') {
			await tasksSettled()
			this.codeInput?.focus()
		}
	}

	/** Another code to the same address, the User's email or a new one. */
	public async resend(): Promise<void> {
		if (this.sending || this.resendIn > 0) return
		const request = this.request
		this.sending = true
		this.sendProblem = null
		this.resent = false
		try {
			const verification = await this.rpc.create()
			// The fan may have moved on to another address meanwhile.
			if (this.request !== request || this.view !== 'code') return
			this.showCode(verification, true)
			this.resent = true
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to send a new code', { code: err.code })
			if (this.request !== request || this.view !== 'code') return
			// The address is the User's email and already verified: it was done
			// on another device.
			if (err.code === Code.FailedPrecondition) {
				await this.readVerifiedUser()
				if (this.request === request && this.view === 'code') {
					this.end('verified')
				}
				return
			}
			this.sendProblem =
				err.code === Code.ResourceExhausted ? 'tooMany' : 'failed'
		} finally {
			if (this.request === request) this.sending = false
		}
	}

	/** So the screen behind the sheet shows the address as verified. */
	private async readVerifiedUser(): Promise<void> {
		try {
			await this.users.refresh()
		} catch (err) {
			// The screens read the User again on their own when they open.
			this.logger.warn('Failed to read the User', { error: err })
		}
	}

	public toAddressStep(): void {
		this.view = 'address'
		this.address = ''
		this.addressSubmitted = false
		this.sendProblem = null
		this.resent = false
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
		const request = this.request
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
				if (this.request === request) this.showCode(verification, true)
			} catch (err) {
				if (!(err instanceof ConnectError)) throw err
				this.logger.warn('Failed to send a code to the address', {
					code: err.code,
				})
				// A refused proof is of no more use; after any other failure it
				// serves the next send.
				if (err.code === Code.PermissionDenied) this.freshSignIn.discard()
				if (this.request !== request) return
				// The server counts the sign-in as too old: ask for a new one. A
				// refused new one is a failure, not another redirect.
				if (err.code === Code.PermissionDenied && !fresh) {
					await this.signInAgain(email)
					return
				}
				this.sendProblem = sendProblemOf(err.code)
			}
		} finally {
			if (this.request === request) this.sending = false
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
		const path = window.location.pathname + window.location.search
		saveEmailVerificationResume({ email, source: this.source, path })
		try {
			await this.freshSignIn.start('emailVerification', {
				returnPath: path,
				loginHint: this.user?.email,
				uiLocales: currentLanguage(this.i18n),
			})
		} catch (err) {
			this.logger.warn('Failed to start the fresh sign-in', { error: err })
			clearEmailVerificationResume()
			this.sendProblem = 'failed'
		}
	}

	private readonly onPageShow = (event: PageTransitionEvent): void => {
		if (!event.persisted || !this.sending) return
		// The fan came back without signing in: nothing is left to open again.
		clearEmailVerificationResume()
		this.sending = false
		this.sendProblem = 'signInFailed'
	}

	/** 「あとで」, a dismiss or a screen change: closed without verifying. */
	public close(): void {
		if (!this.request) return
		this.analytics.capture(Events.EmailVerificationDismissed, {
			source: this.source,
			step: this.view === 'address' ? 'address' : 'code',
		})
		clearEmailVerificationResume()
		this.end('closed')
	}

	private end(outcome: 'verified' | 'closed'): void {
		// The proof of the fresh sign-in never outlives the sheet.
		this.freshSignIn.discard()
		this.request = null
		this.open = false
		this.stopCountdown()
		this.prompt.finish(outcome)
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
