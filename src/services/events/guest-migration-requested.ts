/**
 * Requests migration of the guest follow queue into the authenticated account.
 *
 * Published once per session, when the User is first loaded
 * (`followAccountLoad`), for a sign-up, a sign-in and a start alike: a fan who
 * followed as a guest and then signed in keeps those follows, and a merge left
 * unfinished is taken up again. `FollowStore.migrateGuestFollows` keeps a
 * receipt per account and does nothing on an empty queue, so a repeated request
 * does nothing.
 *
 * Subscribers run best-effort and are not awaited: a partial failure is tried
 * again at the next start.
 */
export class GuestMigrationRequested {
	constructor(public readonly userId: string) {}
}
