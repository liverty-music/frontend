/**
 * Every key and database the fan app writes on the device, and what the end of
 * a session does with it. `test/device-data.node.spec.ts` fails for a write
 * this list does not know, and "Every end of a session clears the same data" in
 * maintain-authenticated-session.spec.ts checks the list in a browser.
 */

export interface DeviceDatum {
	/** The key, or the database or cache name. A trailing `:` or `.` is a prefix. */
	readonly name: string
	readonly store: 'local' | 'session' | 'indexedDB' | 'cache'
	/** Why it stays; absent when the end of a session clears it. */
	readonly stays?: string
}

export const DEVICE_DATA: readonly DeviceDatum[] = [
	// ── Cleared ──────────────────────────────────────────────────────────────
	{ name: 'oidc.user:', store: 'local' },
	{ name: 'wallet', store: 'indexedDB' },
	{ name: 'analytics', store: 'indexedDB' },
	{ name: 'analytics-identity', store: 'cache' },
	{ name: 'guest.followedArtists', store: 'local' },
	{ name: 'guest.home', store: 'local' },
	{ name: 'guest.displayName', store: 'local' },
	{ name: 'guest.accountLoaded', store: 'local' },
	{ name: 'guestMerged:', store: 'local' },
	{ name: 'follow.keptArtists', store: 'local' },
	{ name: 'discovery.concertsFilter', store: 'local' },
	{ name: 'tickets.presets', store: 'local' },
	{ name: 'push.turnedOff', store: 'local' },
	{ name: 'checkout:', store: 'local' },
	{ name: 'verify.sessionId', store: 'local' },
	{ name: 'emailVerification.resume', store: 'session' },
	{ name: 'quest.found', store: 'local' },
	{ name: 'quest.declined', store: 'session' },
	{ name: 'quest.opened', store: 'session' },
	{ name: 'quest.shown', store: 'session' },
	{ name: 'quest.places', store: 'session' },
	{ name: 'quest.declinedPlaces', store: 'session' },

	// ── Stays ────────────────────────────────────────────────────────────────
	{ name: 'language', store: 'local', stays: 'the language of the device' },
	{ name: 'referral', store: 'local', stays: 'the kept referral code' },
	{
		name: 'consent.state',
		store: 'local',
		stays: 'the opt-outs of this browser',
	},
	{ name: 'quest.shared', store: 'local', stays: 'shares made on this device' },
	{
		name: 'my-artists.tierExcluded',
		store: 'local',
		stays: 'kept for a guest and a fan alike',
	},
	{ name: 'my-artists.view', store: 'local', stays: 'screen setting' },
	{ name: 'discovery.view', store: 'local', stays: 'screen setting' },
	{ name: 'beams.enabled', store: 'local', stays: 'screen setting' },
	{ name: 'fab.handed', store: 'local', stays: 'screen setting' },
	{ name: 'animation', store: 'local', stays: 'screen setting' },
	{ name: 'sound.muted', store: 'local', stays: 'sound setting' },
	{ name: 'sound.volume', store: 'local', stays: 'sound setting' },
	{ name: 'onboardingComplete', store: 'local', stays: 'seen on this device' },
	{ name: 'onboarding.story', store: 'local', stays: 'seen on this device' },
	{
		name: 'onboarding.celebrationShown',
		store: 'local',
		stays: 'seen on this device',
	},
	{
		name: 'onboarding.hypeSnackSeen:',
		store: 'local',
		stays: 'seen on this device',
	},
	{
		name: 'timetable.firstShown',
		store: 'local',
		stays: 'seen on this device',
	},
	{
		name: 'welcome.opening-film',
		store: 'local',
		stays: 'one film per person',
	},
	{ name: 'guide.', store: 'local', stays: 'seen guide moments' },
	{ name: 'promptCards.closed', store: 'local', stays: 'cards closed here' },
	{ name: 'pwa.installed', store: 'local', stays: 'the installation' },
	{ name: 'pwa.launchCelebrated', store: 'local', stays: 'the installation' },
	{
		name: 'auth.returnTo',
		store: 'session',
		stays: 'where the forced sign-in returns to',
	},
	{
		name: 'auth.expired',
		store: 'session',
		stays: 'that the sign-in expired, until the fan acts on it',
	},
	{
		name: 'passkeys.returnTo',
		store: 'session',
		stays: 'a redirect under way, for 10 minutes',
	},
	{
		name: 'passkeys.idsBeforeAdd',
		store: 'session',
		stays: 'a redirect under way, for 10 minutes',
	},
	{
		name: 'freshSignIn.started',
		store: 'session',
		stays: 'a redirect under way',
	},
	{
		name: 'analytics:auth-attempt',
		store: 'session',
		stays: 'a start of sign-in, no account data',
	},
	{
		name: 'analytics:pending-auth-start',
		store: 'session',
		stays: 'a start of sign-in, no account data',
	},
	{
		name: 'analytics:landing-visit',
		store: 'session',
		stays: 'the arrival, no account data',
	},
	{
		name: 'preload-reload-time',
		store: 'session',
		stays: 'when the app last reloaded itself',
	},
]

/**
 * How many writes each source file makes. A new write changes a count here, and
 * with it asks what the end of a session does with what it writes.
 */
export const WRITE_SITES: Readonly<Record<string, number>> = {
	'shared/adapter/storage/preload-reload-storage.ts': 1,
	'shared/services/auth-service.ts': 2,
	'src/adapter/storage/animation-preference-storage.ts': 1,
	'src/adapter/storage/auth-attempt-storage.ts': 1,
	'src/adapter/storage/checkout-storage.ts': 1,
	'src/adapter/storage/concerts-filter-storage.ts': 1,
	'src/adapter/storage/consent-storage.ts': 1,
	'src/adapter/storage/discovery-view-storage.ts': 1,
	'src/adapter/storage/email-verification-storage.ts': 1,
	'src/adapter/storage/expired-sign-in-storage.ts': 1,
	'src/adapter/storage/fab-preference-storage.ts': 1,
	'src/adapter/storage/followed-artists-storage.ts': 1,
	'src/adapter/storage/fresh-sign-in-storage.ts': 1,
	'src/adapter/storage/guest-storage.ts': 3,
	'src/adapter/storage/guide-storage.ts': 2,
	'src/adapter/storage/landing-visit-storage.ts': 1,
	'src/adapter/storage/launch-celebration-storage.ts': 1,
	'src/adapter/storage/my-artists-view-storage.ts': 1,
	'src/adapter/storage/onboarding-storage.ts': 2,
	'src/adapter/storage/onboarding-story-storage.ts': 1,
	'src/adapter/storage/opening-film-storage.ts': 1,
	'src/adapter/storage/passkey-return-storage.ts': 2,
	'src/adapter/storage/pending-auth-start-storage.ts': 1,
	'src/adapter/storage/prompt-card-storage.ts': 1,
	'src/adapter/storage/push-turned-off-storage.ts': 1,
	'src/adapter/storage/quest-storage.ts': 1,
	'src/adapter/storage/referral-storage.ts': 1,
	'src/adapter/storage/ticket-preset-storage.ts': 1,
	'src/adapter/storage/tier-excluded-storage.ts': 1,
	'src/adapter/storage/verify-session-storage.ts': 1,
	'src/adapter/storage/wallet-storage.ts': 1,
	'src/lib/analytics/notification-interaction.ts': 3,
	'src/routes/timetable/timetable-route.ts': 3,
	'src/services/account-first-load.ts': 1,
	'src/services/audio-engine.ts': 2,
	'src/services/follow-store.ts': 2,
	'src/services/fresh-sign-in-service.ts': 2,
	'src/services/pwa-install-service.ts': 1,
	'src/util/change-locale.ts': 2,
}
