/**
 * The signed-in fan's User was loaded for the first time in this session,
 * whichever part of the app loaded it. What follows a sign-in hangs on this,
 * so a load that failed right after hosted login only delays it.
 *
 * `UserStore.ensureLoaded` returns once the work given to `waitUntil` settled.
 */
export class UserLoaded {
	private readonly work: Promise<unknown>[] = []

	constructor(
		public readonly userId: string,
		/** The account was created by this load. */
		public readonly isNewAccount = false,
	) {}

	public waitUntil(work: Promise<unknown>): void {
		this.work.push(work)
	}

	public async settled(): Promise<void> {
		await Promise.allSettled(this.work)
	}
}
