import { I18N } from '@aurelia/i18n'
import type { IHydratedController } from '@aurelia/runtime-html'
import { bindable, computed, ILogger, INode, resolve } from 'aurelia'

import { fadeOutInPlace } from '../../failure/fade-out-in-place'
import type { AccountCause, FailureCause } from '../../failure/failure-cause'
import { IAuthService } from '../../services/auth-service'
import { renewStaleSession } from '../../services/renew-stale-session'

/**
 * The least a retry takes on the screen. A failure within a frame or two looks
 * as if the tap did nothing; the number is this app's own.
 */
const SHORTEST_RETRY_MS = 500

/**
 * The page error (OpenSpec
 * `components/infrastructure/fan/web/global/error-messages` and
 * `ui-primitives`): what stands in the place of content that could not be
 * read. It says why, from the catalog's table of causes, and what the fan can
 * do. It never shows the error's own text: that is written for developers and
 * stays in the caller's console log.
 *
 * The caller keeps it shown while it tries again: its `retry-action` returns
 * the promise of the read, and only a read that succeeds takes it away.
 */
export class PageError {
	@bindable public cause: FailureCause | AccountCause = 'service'
	/** Reads the content again; without it there is no button. */
	@bindable public retryAction: (() => unknown) | undefined
	/**
	 * Trying again asks the server as the fan, so the session is renewed first.
	 * Not so for a reload of the app, which needs no session.
	 */
	@bindable public asFan = true
	/** The smaller form, for a part of a screen. */
	@bindable public part = false
	/** Replace the cause's copy where no content failed to load (a sign-in). */
	@bindable public heading = ''
	@bindable public message = ''

	/** The cause on the screen: a retry's new one shows when the retry ends. */
	public shown: FailureCause | AccountCause = 'service'
	/** When the last retry failed, such as 21:04, or ''. */
	public triedAt = ''

	private readonly host = resolve(INode) as HTMLElement
	private readonly auth = resolve(IAuthService)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('PageError')
	private button: HTMLButtonElement | undefined
	private retrying: Promise<void> | null = null
	private left = false

	public binding(): void {
		this.shown = this.cause
	}

	public causeChanged(cause: FailureCause | AccountCause): void {
		if (!this.retrying) this.shown = cause
	}

	public attached(): void {
		this.left = false
		window.addEventListener('online', this.onOnline)
	}

	/**
	 * Gives way to the content by fading out, when only this page error goes.
	 * When the whole screen goes, the screen's own transition moves it.
	 */
	public detaching(
		initiator: IHydratedController,
		parent: IHydratedController | null,
	): Promise<void> | void {
		this.left = true
		window.removeEventListener('online', this.onOnline)
		if (initiator === parent) return fadeOutInPlace(this.host)
	}

	@computed('shown')
	public get titleKey(): string {
		return `failure.${this.shown}.title`
	}

	@computed('shown')
	public get bodyKey(): string {
		return `failure.${this.shown}.body`
	}

	/** Read again; a tap while that runs joins it. */
	public retry(): Promise<void> {
		this.retrying ??= this.runRetry().finally(() => {
			this.retrying = null
		})
		return this.retrying
	}

	private async runRetry(): Promise<void> {
		const started = performance.now()
		try {
			// The session may have gone stale meanwhile: every read would then
			// take the fan for a guest. A guest has nothing to renew.
			if (this.asFan && !this.auth.isAuthenticated)
				await renewStaleSession(this.auth)
			if (this.left) return
			await this.retryAction?.()
		} catch (err) {
			// A read that rejects has failed like one that settles in an error.
			this.logger.warn('Reading again failed', { error: err })
		}
		// At least one task, in which a read that succeeded takes this away.
		const rest = SHORTEST_RETRY_MS - (performance.now() - started)
		await new Promise((resolve) => setTimeout(resolve, Math.max(0, rest)))
		if (this.left) return
		this.shown = this.cause
		this.triedAt = new Intl.DateTimeFormat(this.i18n.getLocale(), {
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
		}).format()
	}

	/**
	 * The connection is back: read once, as the copy of "offline" promises. A
	 * click, so the button shows that it runs.
	 */
	private readonly onOnline = (): void => {
		if (this.shown === 'offline' || this.shown === 'noAnswer') {
			this.button?.click()
		}
	}
}
