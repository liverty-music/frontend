export const StorageKeys = {
	// Retired: the count of unanswered hype-change push offers, when the offer
	// stopped at 3. The offer has no limit now; main.ts removes the key on
	// startup.
	pushOfferDeclines: 'push.offerDeclines',
	pwaInstalled: 'pwa.installed',
	// Set once the first launch from the home screen has been celebrated on
	// this device (src/adapter/storage/launch-celebration-storage.ts).
	launchCelebrated: 'pwa.launchCelebrated',
	// The prompt cards the fan closed: a JSON array of card kinds ('sign_up',
	// 'install'). Emptied when the fan next follows an artist or changes a hype
	// level, so a closed card comes back (see prompt-card-service.ts).
	promptCardsClosed: 'promptCards.closed',
	questShared: 'quest.shared',
	questDeclined: 'quest.declined',
	questOpened: 'quest.opened',
	questShown: 'quest.shown',
	questPlaces: 'quest.places',
	questDeclinedPlaces: 'quest.declinedPlaces',
	// Set once Timetable has shown a concert on this device.
	timetableFirstShown: 'timetable.firstShown',
	// Celebration shown-once flag (guest light tier on first timetable arrival).
	// Shared with the E2E suite, which seeds/removes this key to control the
	// celebration overlay's visibility.
	celebrationShown: 'onboarding.celebrationShown',
	// Collapsed onboarding-complete flag (single-flag onboarding state). Absent
	// key means the user is still onboarding.
	onboardingComplete: 'onboardingComplete',
	// The onboarding story chosen at the first arrival.
	onboardingStory: 'onboarding.story',
	// Discovery bubble sound-effect preferences. '1'/'0' for mute, '0'..'1' for volume.
	soundMuted: 'sound.muted',
	soundVolume: 'sound.volume',
	// Laser beam spotlight effect on timetable. 'true'/'false', defaults to off.
	beamsEnabled: 'beams.enabled',
	// FAB action-launcher placement (left-handed mode). 'left'/'right',
	// defaults to 'right' (bottom-right corner). Mirrors the beam preference.
	fabHanded: 'fab.handed',
	// The Settings "Animation" switch: 'on' or 'off'. Absent until the fan
	// chooses, and the device's reduce-motion setting decides meanwhile.
	animation: 'animation',
	// The Discovery view used last on this device: 'artists' (the bubbles) or
	// 'concerts' (the Concerts view). Absent, or the retired 'nearby', means
	// the bubbles.
	discoveryView: 'discovery.view',
	// The opening film of Welcome this device is assigned to: 'beam' or
	// 'signal'. Absent until the first visit to Welcome. Survives sign-in and
	// sign-out, so a person sees one film.
	welcomeOpeningFilm: 'welcome.opening-film',
	// The My Artists view used last on this device: 'list' or 'tier'. Absent
	// means the list.
	myArtistsView: 'my-artists.view',
	// The artists the fan keeps off the tier list image: a JSON array of
	// artist ids. Kept for a guest and a signed-in fan alike, survives sign-up,
	// and an artist's id is dropped when the artist is unfollowed.
	tierExcluded: 'my-artists.tierExcluded',
	// The Concerts view's filter kept for the next visit: JSON
	// { areaCode, datePreset } (see concerts-filter-storage.ts). Cleared on
	// sign-in, sign-up and sign-out.
	concertsFilter: 'discovery.concertsFilter',
	// Retired: the same filter under the view's former name; main.ts removes
	// the key on startup.
	nearbyFilter: 'discovery.nearbyFilter',
	// The language last applied on this device, in every auth state; the
	// i18next detector reads it on boot (see FanI18nConfiguration).
	language: 'language',
	// The design the fan chose for each virtual ticket: JSON { [ticketId]:
	// preset } (see ticket-preset-storage.ts). Kept on this device only and
	// cleared on sign-out.
	ticketPresets: 'tickets.presets',
} as const

/**
 * Keys stored in `sessionStorage` rather than `localStorage` — these are
 * scoped to the current browser tab and cleared on tab close. Per-tab
 * scoping is intentional: cross-tab coordination is not needed for these
 * flags, and the looser bound (one event per tab per session) is the
 * desired behavior.
 */
export const SessionKeys = {
	// Set after the follow-reconcile task runs in the current tab so the
	// receipt-keyed reconcile fires at most once per tab. Cleared again if the
	// reconcile defers (no user id yet) so the next start retries. Per-tab
	// scoping is acceptable because the backend Follow/SetHype calls are
	// idempotent and the receipt makes queue-level migration exactly-once.
	followReconcileAttempted: 'follow.reconcileAttempted',
} as const

// Per-account guest-merge receipt. Written once a follow migration completes
// for an account; its PRESENCE — not the presence of guest follow data —
// decides whether boot reconciliation re-migrates. This makes follow migration
// exactly-once per account and prevents resurrecting state the user reverted
// after sign-up (migrate-then-clear-failed → reboot would otherwise re-follow).
export function guestMergedReceiptKey(userId: string): string {
	return `${GUEST_MERGED_RECEIPT_PREFIX}${userId}`
}

// Shared prefix for the per-account guest-merge receipt keys. The receipt's
// lifetime is ONE authenticated session: it prevents resurrecting reverted
// state WITHIN a session, but on sign-out every receipt is removed (by prefix,
// since the signed-out user's id is already cleared from in-memory + cached
// state by then) so a fresh post-sign-out guest session can migrate again.
export const GUEST_MERGED_RECEIPT_PREFIX = 'guestMerged:'
