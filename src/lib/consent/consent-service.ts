import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import {
	CONSENT_KEY,
	loadConsentState,
	saveConsentState,
} from '../../adapter/storage/consent-storage'
import { ConsentChanged } from './consent-changed'

/**
 * Per-purpose opt-out state for product analytics and session replay.
 * Surfaced read-only via `IConsentService`; the shape mirrors the persisted
 * record so downstream consumers (notably `AnalyticsService`) never see
 * anything richer than the user's current opt-out posture.
 *
 * Legal model (an opt-out, NOT a consent gate):
 *   Identified product analytics is enabled by default for authenticated
 *   users. Personal data is transferred to PostHog, Inc. (United States)
 *   without per-user consent, because the signed Data Processing Agreement
 *   holds it to measures equivalent to the APPI (Article 28). The purpose of
 *   use is published (利用目的の通知・公表) in the Privacy Policy, not asked
 *   on a signup consent screen.
 *
 * The opt-out covers what the app sends from the device. The backend's events
 * (a follow, a purchase) are recorded whatever it says, as the Settings toggle
 * and the Privacy Policy tell the fan.
 *
 * Field semantics (both default ON / not-opted-out):
 *   - `analytics`: covers PostHog event capture, identification with the
 *     real user id, and persistent storage (localStorage / cookies). When
 *     false (opted out), AnalyticsService suppresses all capture
 *     (`opt_out_capturing`), reverts to memory-only persistence, and resets
 *     the identity link.
 *   - `sessionReplay`: covers session recording ONLY. When false (opted
 *     out), session recording is disabled via `set_config`; event capture
 *     and identity are unaffected.
 *
 * APPI 要配慮個人情報 (sensitive personal information) is NEVER governed by
 * this opt-out state: sensitive categories always require explicit opt-in
 * and cannot be acquired via opt-out, so their exclusion is enforced
 * structurally in `AnalyticsService` (property allowlist + replay masking),
 * not here.
 */
export type ConsentState = {
	readonly analytics: boolean
	readonly sessionReplay: boolean
}

/** Consent purpose name; mirrors the keys of `ConsentState`. */
export type ConsentPurpose = 'analytics' | 'sessionReplay'

/**
 * Read + mutate surface for the per-purpose opt-out state. Read getters
 * (`analytics`, `sessionReplay`) report the current posture (`true` = not
 * opted out = enabled). Mutators (`grant`, `revoke`) flip a purpose and
 * are consumed by the settings page opt-out toggles.
 *
 * Every mutator MUST write back to localStorage AND publish a
 * `ConsentChanged` event on `IEventAggregator` so subscribers (currently
 * just `AnalyticsService`) can update their SDK posture synchronously with
 * the user's choice.
 */
export interface IConsentService {
	/**
	 * `true` iff analytics is enabled (the default; user has not opted out).
	 * Covers PostHog event capture, identification with the real user id,
	 * and persistent client-side storage. Polled by `AnalyticsService`.
	 */
	readonly analytics: boolean
	/**
	 * `true` iff session replay is enabled (the default; user has not opted
	 * out). Controls session recording only — independent of `analytics`.
	 */
	readonly sessionReplay: boolean

	/** Opt a purpose back IN (enable); persists + publishes `ConsentChanged`. */
	grant(purpose: ConsentPurpose): void
	/** Opt OUT of a purpose (disable); persists + publishes `ConsentChanged`. */
	revoke(purpose: ConsentPurpose): void
}

export const IConsentService = DI.createInterface<IConsentService>(
	'IConsentService',
	(x) => x.singleton(ConsentService),
)

/**
 * Default-on posture: both purposes enabled. Under the opt-out model a fresh authenticated user with no stored decision reads as BOTH ON
 * — analytics is enabled by default and the user opts out at will. This
 * replaces the former fail-closed (`false`) opt-in defaults.
 */
const DEFAULT_STATE: ConsentState = Object.freeze({
	analytics: true,
	sessionReplay: true,
})

/**
 * Singleton service owning the per-purpose opt-out state. Hydrates from
 * localStorage on construction; corrupt or absent blobs fall back to the
 * default-on posture rather than throwing — a crashed boot is strictly
 * worse than a silently re-defaulted preference, and default-on is the
 * intended posture for a fresh account under the opt-out model.
 */
export class ConsentService implements IConsentService {
	private readonly logger = resolve(ILogger).scopeTo('ConsentService')
	private readonly ea = resolve(IEventAggregator)

	// `@observable` so the `analytics` / `sessionReplay` getters re-evaluate
	// every dependent binding (e.g. the Settings opt-out toggles) on
	// reassignment — consumers bind the getters directly with no
	// component-local mirror. Mutated via immutable reassignment in
	// `applyMutation`, which is what the observable setter needs to fire.
	@observable private state: ConsentState = DEFAULT_STATE
	/** The last write failed: the stored record is older than `state`. */
	private unsaved = false

	public constructor() {
		this.hydrate()
		// Another tab changed an opt-out: it holds here too.
		if (typeof window !== 'undefined') {
			window.addEventListener('storage', (event: StorageEvent) => {
				if (event.key !== CONSENT_KEY && event.key !== null) return
				// Written by that tab, so newer than a choice not saved here.
				this.unsaved = false
				this.change(loadConsentState() ?? DEFAULT_STATE)
			})
		}
	}

	public get analytics(): boolean {
		return this.state.analytics
	}

	public get sessionReplay(): boolean {
		return this.state.sessionReplay
	}

	public grant(purpose: ConsentPurpose): void {
		this.applyMutation(purpose, true)
	}

	public revoke(purpose: ConsentPurpose): void {
		this.applyMutation(purpose, false)
	}

	// -- Internals --------------------------------------------------------

	/**
	 * Applies a per-purpose opt-out mutation: read the stored state, change the
	 * one purpose the fan touched and write it, in one synchronous step, so that
	 * another tab's choice of the other purpose stays. A value a purpose already
	 * holds is neither written nor published.
	 */
	private applyMutation(purpose: ConsentPurpose, value: boolean): void {
		const stored = this.unsaved ? null : loadConsentState()
		const current = stored
			? { analytics: stored.analytics, sessionReplay: stored.sessionReplay }
			: this.state
		const next = { ...current, [purpose]: value }
		if (current[purpose] !== value) {
			this.unsaved = !saveConsentState(next)
			if (this.unsaved) {
				this.logger.warn('Failed to persist consent state to localStorage')
			}
		}
		if (this.change(next)) {
			this.logger.info('Opt-out state changed', { purpose, value })
		}
	}

	/**
	 * Take `next` as the state and publish it, unless it is the state already:
	 * `AnalyticsService` reads `ConsentChanged` as a trigger to reconfigure the
	 * SDK. True when it changed.
	 */
	private change(next: ConsentState): boolean {
		const { analytics, sessionReplay } = next
		if (
			analytics === this.state.analytics &&
			sessionReplay === this.state.sessionReplay
		) {
			return false
		}
		this.state = { analytics, sessionReplay }
		this.ea.publish(new ConsentChanged(this.state))
		return true
	}

	private hydrate(): void {
		const parsed = loadConsentState()
		if (parsed === null) return
		this.state = {
			analytics: parsed.analytics,
			sessionReplay: parsed.sessionReplay,
		}
	}
}
