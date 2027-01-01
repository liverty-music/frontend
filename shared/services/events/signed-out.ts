/**
 * Why a session ended:
 * - `signed_out`: the fan signed out.
 * - `forced`: a request was refused and the session cannot be renewed.
 * - `rejected`: the identity provider rejected the refresh token.
 * - `account_switch`: a sign-in for another account replaced the session.
 * - `deleted`: the account was deleted.
 * - `elsewhere`: another tab ended or replaced the stored session.
 */
export type SessionEndReason =
	| 'signed_out'
	| 'forced'
	| 'rejected'
	| 'account_switch'
	| 'deleted'
	| 'elsewhere'

/**
 * Published when a session ends, by `AuthService.endSession` or, for a session
 * ended in another tab, by `AuthService.followOtherTabs`. It comes before the
 * stored session is removed, so a subscriber can still act with it.
 *
 * Each owner of the ended account's data subscribes and clears its own:
 * clearing is idempotent and order-independent, so there is no orchestrator.
 * Work that has to finish before the session is removed goes to `waitUntil`.
 * An owner of data kept on the device must be constructed before the session
 * is restored (`main.ts`), or an end at the start passes it by.
 */
export class SignedOut {
	private readonly work: Promise<unknown>[] = []

	constructor(
		public readonly reason: SessionEndReason,
		/**
		 * Another account is already stored, as when another tab signed in over
		 * this one. What the device keeps may be that account's by now, and the
		 * tab that signed in has cleared the ended one's, so a subscriber
		 * forgets only what it holds in this tab.
		 */
		public readonly nextAccountStored = false,
	) {}

	/** Hold the end of the session open until `work` settles. */
	public waitUntil(work: Promise<unknown>): void {
		this.work.push(work)
	}

	/** Settles once everything given to `waitUntil` has. */
	public async settled(): Promise<void> {
		await Promise.allSettled(this.work)
	}
}
