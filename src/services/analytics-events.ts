import type { Hype } from '../entities/follow'
import type {
	AccountLoadErrorKind,
	AccountLoadMoment,
} from './events/account-load-failed'
/**
 * Canonical product-analytics event catalogue emitted from the Aurelia 2 PWA.
 *
 * Every PostHog event sent from the frontend MUST be one of the entries below.
 * Event names follow the convention `domain.action[.outcome]` in dot.case;
 * property keys use `snake_case`. The companion catalogue at
 * `specification/docs/analytics/event-catalog.md` is the source of truth for
 * names, sources (FE/BE), required properties, and consuming dashboards.
 *
 * Trust-critical events (ticket purchase completion, ZK proof verification,
 * push delivery confirmation, account state changes) are emitted from the
 * backend through `backend/internal/usecase/analytics_events.go` and are NOT
 * listed here. Paired events such as `notification.requested` (FE) and
 * `push_subscription.subscribed` (BE) intentionally appear in both catalogues
 * to measure the gap between user intent and server-confirmed outcome.
 *
 * Type-safety contract:
 *
 *   The `Events` map exposes each event as a string-literal name. The
 *   `EventPropsMap` type maps each name literal to its required property
 *   shape. The `EventProps<E>` helper derives the matching property type
 *   from a name literal. Consumers capture events through a single typed
 *   function (provided by the forthcoming AnalyticsService) whose signature
 *   ensures the name and props match at compile time:
 *
 *     capture<E extends EventName>(name: E, props: EventProps<E>): void
 *
 *   Misuse such as `capture(Events.ArtistSearch, someConcertProps)` fails
 *   the typecheck — name and props cannot drift apart.
 *
 * OpenTelemetry trace correlation:
 *
 *   The `trace_id` property is intentionally absent from every payload
 *   type. AnalyticsService injects it from the active OTel span before
 *   handing the event to the PostHog SDK, matching the symmetric pattern
 *   implemented in the backend posthog adapter
 *   (backend/internal/infrastructure/analytics/posthog/posthog_client.go).
 *   Call sites do not need to plumb trace_id manually.
 */

export type EventSource =
	| 'page'
	| 'artist_page'
	| 'search_result'
	| 'timetable'
	| 'notification'
	| 'discovery_artists'
	| 'discovery_concerts'
	| 'concert_page'

// -- Per-event property type declarations -------------------------------------

export type ArtistSearchProps = {
	/** Length of the query string; the query text itself is NOT captured. */
	query_length: number
	result_count: number
}

/** A concert was shown: the concert sheet opened, or the Concert page showed it. */
export type ConcertDetailViewedProps = {
	event_id: string
	/** The performer shown first; absent when the concert names none. */
	artist_id?: string
	/** The screen that opened the sheet, or `concert_page`. */
	source: EventSource
}

/** Values a ticket event shares: the Event, the TicketStock and the count. */
type TicketChoiceProps = {
	event_id: string
	ticket_stock_id: string
	ticket_count: number
}

/**
 * The lottery entry screen started the entry (its first
 * LotteryEntryService.AuthorizeCard succeeded).
 */
export type TicketLotteryEntryStartedProps = TicketChoiceProps

/**
 * Confirming the lottery entry succeeded. Paired with the backend
 * `lottery_entry.won` and `lottery_entry.lost` events.
 */
export type TicketLotteryEntrySubmittedProps = TicketChoiceProps

/**
 * Continuing from the checkout's count step started holding the tickets.
 * Paired with the backend `order.paid` / `checkout.expired` events.
 */
export type TicketPurchaseInitiatedProps = TicketChoiceProps & {
	/** Price band of one ticket; see `priceBucket`. */
	price_bucket: PriceBucket
}

/** Coarse price band of one ticket in yen, 税込. */
export type PriceBucket =
	'free' | 'under_3000' | '3000_5999' | '6000_9999' | '10000_plus'

export function priceBucket(yen: number): PriceBucket {
	if (yen <= 0) return 'free'
	if (yen < 3000) return 'under_3000'
	if (yen < 6000) return '3000_5999'
	if (yen < 10000) return '6000_9999'
	return '10000_plus'
}

/** The checkout steps that are reported (not loading or a read failure). */
export type ReportedCheckoutStep =
	| 'verify-required'
	| 'count'
	| 'personal-details'
	| 'payment'
	| 'confirm'
	| 'done'
	| 'outcome'

/** The checkout showed one of its steps. */
export type CheckoutStepViewedProps = {
	event_id: string
	ticket_stock_id: string
	step: ReportedCheckoutStep
}

/** A visitor tapped `[Get Started]` on the landing page. */
export type OnboardingStartedProps = Record<string, never>

/** An opening film of Welcome. */
export type ReportedOpeningFilm =
	'horizon' | 'scratch' | 'beam' | 'signal' | 'cross' | 'warp'

/** The two opening films Welcome compares; a device is assigned one of them. */
export type ComparedOpeningFilm = 'beam' | 'signal'

/**
 * The waiting picture of the opening film a device is assigned to was drawn,
 * before any tap: the exposure event of the Experiment `welcome-opening-film`. PostHog reads the
 * variant from `$feature/<flag key>`, and a value given here wins over the one
 * its SDK adds
 * (https://posthog.com/docs/experiments/running-experiments-without-feature-flags).
 */
export type WelcomeOpeningViewedProps = {
	film: ComparedOpeningFilm
	'$feature/welcome-opening-film': ComparedOpeningFilm
}

/**
 * The visitor started an opening film, and it played with its sound for the first
 * time on this visit.
 */
export type WelcomeSoundPlayedProps = { film: ReportedOpeningFilm }

/**
 * Screen 1 of Welcome came into view for the first time on a visit to the
 * page, with the opening film of that visit.
 */
export type WelcomeHeroViewedProps = { film: ReportedOpeningFilm }

/** The screen or control a sign-up or sign-in was started from. */
export type AuthStartSource =
	| 'welcome'
	| 'discovery_concerts_prompt'
	| 'concert_page'
	| 'my_artists_prompt'
	| 'ticket_notify'
	| 'settings'
	| 'follow_limit_sheet'
	| 'plan'
	| 'quest_ticket'

/**
 * The app sent the person to hosted login. Paired with the account events
 * the backend sends once the account exists.
 */
export type AuthStartedProps = {
	kind: 'sign_up' | 'sign_in'
	source: AuthStartSource
}

/** The screen a follow, or the follow limit, happened on. */
export type FollowScreen = 'discovery' | 'concert_page' | 'other'

/** A guest's follow took effect (a signed-in follow is reported by the server). */
export type ArtistFollowGuestProps = {
	artist_id: string
	/** Artists the guest follows after this follow. */
	followed_count: number
	source: FollowScreen
}

/** A guest unfollowed an artist (a signed-in unfollow is reported by the server). */
export type ArtistUnfollowGuestProps = {
	artist_id: string
	/** Artists the guest still follows. */
	followed_count: number
}

/** A guest chose another hype level (a signed-in change is reported by the server). */
export type ArtistHypeChangeGuestProps = {
	artist_id: string
	/** The level chosen. */
	hype: Hype
}

/** A FollowPlan tier as events name it. */
export type AnalyticsFollowTier = 'live_house' | 'hall' | 'arena'

/** The follow limit sheet opened. */
export type FollowLimitShownProps = {
	/** `guest`: a visitor without an account, who has no plan. */
	tier: AnalyticsFollowTier | 'guest'
	source: FollowScreen
}

/** The fan chose a tier on the Plan screen or in the follow limit sheet. */
export type FollowPlanChosenProps = {
	tier: AnalyticsFollowTier
	/** The tier the fan had when choosing. */
	previous_tier: AnalyticsFollowTier
}

/**
 * Why the sign-in callback failed: `rejected` (hosted login answered with an
 * error), `network`, `state_missing` (a callback with no sign-in started in
 * this tab) or `other`.
 */
export type AuthFailureKind = 'rejected' | 'network' | 'state_missing' | 'other'

/** The account notice was shown for the first time in a session. */
export type AccountLoadFailedProps = {
	error_kind: AccountLoadErrorKind
	during: AccountLoadMoment
}

/** The sign-in callback showed its failure screen. */
export type AuthFailedProps = {
	/** `unknown`: no start of this sign-in is kept in this tab. */
	flow: 'sign_up' | 'sign_in' | 'unknown'
	source: AuthStartSource | 'unknown'
	failure_kind: AuthFailureKind
}

/** Timetable showed concerts on this device for the first time. */
export type TimetableFirstShownProps = {
	concert_count: number
	is_guest: boolean
}

/** The entrance screen of an in-app browser was shown. */
export type BrowserHandoffShownProps = {
	/** The app whose in-app browser this is, e.g. `twitter`. */
	app: string
}

export type BrowserHandoffChosenProps = {
	choice: 'open_in_browser' | 'copy_address'
}

/** The fan's account was deleted. */
export type AccountDeletedProps = Record<string, never>

/** What opened the email verification sheet. */
/** The step of the email verification sheet a fan can close it at. */
export type EmailVerificationStep = 'code' | 'address'

/** The email verification sheet opened. No event carries an address or a code. */
export type EmailVerificationOpenedProps = Record<string, never>

/** The email verification sheet closed without verifying an address. */
export type EmailVerificationDismissedProps = {
	step: EmailVerificationStep
}

/** An address was verified in the email verification sheet. */
export type EmailVerificationVerifiedProps = {
	/** The verified address replaced the User's email. */
	is_change: boolean
}

/** Discovery's onboarding progress reached ready (the link to the Timetable). */
export type OnboardingTimetableReadyProps = {
	followed_count: number
	artists_with_concerts_count: number
}

/** The merge of a guest's follows into the new account finished. */
export type GuestFollowsMergedProps = {
	merged_count: number
}

/** A Quest as events name it. */
export type AnalyticsQuest =
	| 'follow'
	| 'sign_up'
	| 'install'
	| 'push'
	| 'journey'
	| 'hype'
	| 'share_tier_list'
	| 'share_lineup'

/** A quest ticket was shown (once per session), opened or declined. */
export type QuestProps = { quest: AnalyticsQuest }

/** The Timetable found a Quest done that it had found open for the same fan. */
export type QuestCompletedProps = QuestProps & {
	/** The fan opened the Quest's ticket in between. */
	ticket_opened: boolean
}

/** Where a push-permission request started. */
export type PermissionRequestSource =
	| 'notification_prompt'
	| 'event_detail_sheet'
	| 'settings'
	| 'launch_sheet'
	| 'checkout'
	| 'quest_ticket'

/** The fan answered the browser's push-permission request. */
export type NotificationPermissionResultProps = {
	/** `dismissed`: the request closed without an answer. */
	answer: 'granted' | 'denied' | 'dismissed'
	source: PermissionRequestSource
}

/** A prompt card was shown, once per visit to the screen. */
export type PromptCardShownProps = {
	/** The card: `sign_up` asks a guest to sign up, `install` offers the home screen. */
	kind: 'sign_up' | 'install'
	screen: 'my_artists'
}

/** The fan closed a prompt card. */
export type PromptCardDismissedProps = PromptCardShownProps

/** Where the fan started installing from. */
export type PwaInstallPlacement =
	| 'prompt_card'
	| 'settings'
	| 'action_menu'
	| 'push_offer'
	| 'checkout'
	| 'quest_ticket'

/** The fan started the install from an offer. */
export type PwaInstallAnsweredProps = {
	answer: 'accepted' | 'dismissed' | 'guide_opened'
	/** The place the fan pressed the install offer in. */
	placement: PwaInstallPlacement
}

/** The app was installed. */
export type PwaInstalledProps = {
	/** `appinstalled`: the browser reported it; `confirmed`: the fan said so (iOS). */
	via: 'appinstalled' | 'confirmed'
}

/** The fan opened a concert's source link from the event detail sheet. */
export type ConcertSourceClickedProps = {
	event_id: string
	artist_id: string
}

/** The fan used an add-to-calendar control. */
export type ConcertCalendarAddedProps = {
	event_id: string
	artist_id?: string
	surface: 'detail_sheet' | 'concert_page'
}

/** The fan used the concert page's share control. */
export type ConcertSharedProps = {
	event_id: string
	method: 'share_sheet' | 'copy_link'
	/** `cancelled` only where the device reports it (the share sheet). */
	outcome: 'completed' | 'cancelled' | 'failed'
}

/** The fan used the Settings 友達に教える row. */
export type AppSharedProps = {
	/** `copied`: the browser has no share sheet, so the address was copied. */
	outcome: 'completed' | 'cancelled' | 'copied' | 'failed'
}

/** What a share preview shows. */
export type SharePreviewKind = 'tier' | 'timetable'

/** The screen a preview of the live lineup was shown on, or shared from. */
export type LineupScreen = 'timetable' | 'timetable_pick'

/**
 * A share preview opened and read what it shows, or the picking screen showed
 * the festival poster.
 */
export type SharePreviewOpenedProps = {
	kind: SharePreviewKind
	screen: LineupScreen
	/** Artists or concerts the images show; 0: the fan is told how to add one. */
	item_count: number
}

/** The screen the display name sheet was opened from. */
export type DisplayNameSurface = 'tier' | 'settings'

/** The fan saved a new or removed display name; the name is never sent. */
export type DisplayNameChangedProps = {
	surface: DisplayNameSurface
	is_set: boolean
}

/** How a share of images from a share preview ended. */
export type ShareImagesOutcome =
	'completed' | 'cancelled' | 'downloaded' | 'failed'

/** The fan's share of the live lineup images ended. */
export type TimetableSharedProps = {
	/** `downloaded`: the browser cannot share files. */
	outcome: ShareImagesOutcome
	screen: LineupScreen
	/** Concerts the shared images show. */
	concert_count: number
	/** Which of the two images the fan chose. */
	images: 'poster' | 'timetable' | 'both'
	/** The shared images showed a display name. */
	has_display_name: boolean
}

/** The fan's share of the tier list image ended. */
export type TierSharedProps = {
	/** `downloaded`: the browser cannot share files. */
	outcome: ShareImagesOutcome
	/** Artists the image shows. */
	artist_count: number
	/** Artists the fan keeps off the image. */
	excluded_count: number
	/** The shared image showed a display name. */
	has_display_name: boolean
}

/** The fan shared the image of a virtual ticket. */
export type TicketImageSharedProps = {
	event_id: string
	/** `downloaded`: the browser cannot share files. */
	outcome: 'completed' | 'cancelled' | 'downloaded'
}

/**
 * What the fan did with a Notification. An older push message without a type is
 * reported without one.
 */
type NotificationInteractionProps = {
	notification_id: string
	/** The Notification's type, e.g. `sales_reminder`. */
	type?: string
	/** A sales reminder's milestone. */
	milestone?: string
	/** Path of the screen the notification opens. */
	path: string
}

export type NotificationOpenedProps = NotificationInteractionProps & {
	/** Where the fan opened it. */
	source: 'push' | 'notification_center'
}

export type NotificationDismissedProps = NotificationInteractionProps

export type WebVitalsProps = {
	/** Metric name: LCP, INP, or CLS. */
	name: 'LCP' | 'INP' | 'CLS'
	/** Value in milliseconds (CLS is unitless 0–∞). */
	value: number
	rating: 'good' | 'needs-improvement' | 'poor'
	/** Soft or hard navigation type. */
	navigation_type: string
	/** Current route pathname at measurement time. */
	route: string
}

export type LongAnimationFrameProps = {
	/** Frame duration in milliseconds (≥ 100ms). */
	duration_ms: number
	/** sourceFunctionName of the longest script in the frame. */
	top_function: string
	/** sourceURL of the longest script in the frame. */
	top_script: string
	/** Route pathname where the long frame occurred. */
	route: string
}

export type SlowInteractionProps = {
	/** Pointer, keyboard, or click event type. */
	interaction_type: string
	/** Interaction processing duration in milliseconds (≥ 150ms). */
	duration_ms: number
	/** Route pathname where the slow interaction occurred. */
	route: string
}

/**
 * One reporting-window aggregate of client-observed Connect-RPC call telemetry
 * (see the `frontend-client-rpc-telemetry` capability). Emitted at most a few
 * times per session — NOT per RPC. Carries only non-PII observability data:
 * coarse latency-bucket counts, terminal-outcome tallies, and method identity,
 * so p95/p99 (including the auth-retry tail) and the client-side
 * `DeadlineExceeded` rate are computed at query time from the distribution.
 */
export type RpcCallTelemetryProps = {
	/** Wall-clock span of the aggregated window, in ms. */
	window_ms: number
	/** Total RPC calls in the window. */
	total: number
	/** Calls that succeeded. */
	ok: number
	/** Calls aborted by the client-side deadline. */
	deadline_exceeded: number
	/** Calls cancelled intentionally (navigation/unmount). */
	canceled: number
	/** Calls that failed with any other error code. */
	error: number
	/**
	 * Latency-bucket upper-bound (ms, string key) → count for non-empty buckets;
	 * the `overflow` key counts calls slower than the largest bound. The
	 * distribution is shipped as-is; percentiles are computed at query time.
	 */
	buckets: Record<string, number>
	/** RPC method identity → `[total, deadline_exceeded]` compact tally. */
	methods: Record<string, [number, number]>
}

/**
 * Cold-visit Discovery reveal timings: one event per visit that painted ghost
 * placeholder bubbles, sent once every bubble shows an artist name. Each
 * timing is measured from the moment Discovery was opened (see `entry`).
 */
export type DiscoveryRevealProps = {
	/**
	 * `page_load` when Discovery was the document's first route (timings from
	 * `performance.timeOrigin`); `in_app` for an in-app navigation (timings
	 * from the route's `loading()`).
	 */
	entry: 'page_load' | 'in_app'
	/** Initial-load path: global top artists, or similar artists of seeds. */
	path: 'top' | 'seed_similar'
	/** Followed artists used as seeds (0 on the `top` path). */
	seed_count: number
	/**
	 * Until the first bubble was drawn: a ghost placeholder, or an artist when
	 * the artists arrived before any ghost could be drawn.
	 */
	ghosts_ms: number
	/** Until the first artist name was drawn. */
	first_name_ms: number
	/** Until every bubble showed an artist name. */
	all_names_ms: number
}

/**
 * The frames of Discovery's artist bubbles over one visit: one event when the
 * visit ends (the fan leaves Discovery, switches to the Concerts view, or
 * hides the page), over the frames in which the field was shown and running.
 * Not sent for a visit with fewer than 30 measured frames.
 */
export type DiscoveryFramesProps = {
	/** Frames measured. */
	frames: number
	/** Median interval between frames, in ms. */
	interval_p50_ms: number
	/** 95th-percentile interval between frames, in ms. */
	interval_p95_ms: number
	/** The longest frame interval, in ms. */
	longest_ms: number
	/** Frames whose interval was longer than 50 ms. */
	over_50ms: number
	/** Bubbles in the field when the visit ended. */
	bubbles: number
	/** Whether bubble names were painted off the main thread on this device. */
	names_off_main_thread: boolean
	/**
	 * Frames measured in the first 2.2 s after the first bubble was drawn. This
	 * and the two figures after it are left out when no field bled in on the
	 * visit, or when the visit ended or the field was paused before those 2.2 s
	 * were over.
	 */
	entrance_frames?: number
	/** 95th-percentile interval between the entrance's frames, in ms. */
	entrance_p95_ms?: number
	/** The longest frame interval of the entrance, in ms. */
	entrance_longest_ms?: number
}

/** The home-area prompt opened on a screen. */
export type HomeAreaPromptShownProps = {
	surface: 'timetable'
	is_onboarding: boolean
}

/** The fan chose a home area, in the prompt or on the Settings page. */
export type HomeAreaChosenProps = {
	surface: 'timetable' | 'settings'
	is_onboarding: boolean
}

/** The fan switched My Artists between its list view and its Tier view. */
export type MyArtistsViewChangedProps = {
	view: 'list' | 'tier'
	/**
	 * `swap_tile`: the tile at the bottom; `onboarding`: the Discovery progress
	 * link of the tier-list story.
	 */
	source: 'swap_tile' | 'onboarding'
}

/** The guide moments (guide-moment surface). */
export type GuideMoment =
	| 'discovery.follow'
	| 'discovery.swap'
	| 'concerts.filter'
	| 'sheet.notify'
	| 'myArtists.tier'

type GuideMomentProps = {
	moment: GuideMoment
	is_guest: boolean
	is_onboarding: boolean
}

/** A guide moment appeared. */
export type GuideShownProps = GuideMomentProps

/** The fan used the target of a shown guide moment. */
export type GuideActedProps = GuideMomentProps

/** A shown guide moment ended without the fan using its target. */
export type GuideDismissedProps = GuideMomentProps & {
	/**
	 * `other_tap`: a tap outside the target; `route_leave`: the fan left the
	 * screen; `blocked`: a sheet, dialog or celebration opened over it.
	 */
	reason: 'other_tap' | 'route_leave' | 'blocked'
}

// -- Name catalogue and type-level wiring --------------------------------------

/**
 * `Events` is the canonical mapping from a human-readable code reference to
 * the wire-level event-name literal. Each value is a string literal narrowed
 * via the outer `as const`; no runtime carrier object is allocated for
 * properties.
 *
 *   analytics.capture(Events.ConcertDetailViewed, {
 *     event_id: event.id.value,
 *     artist_id: artist.id.value,
 *     source: 'timetable',
 *   })
 */
export const Events = {
	ArtistSearch: 'artist.search',
	ConcertDetailViewed: 'concert.detail.viewed',
	TicketLotteryEntryStarted: 'ticket.lottery.entry.started',
	TicketLotteryEntrySubmitted: 'ticket.lottery.entry.submitted',
	TicketPurchaseInitiated: 'ticket.purchase.initiated',
	CheckoutStepViewed: 'checkout.step.viewed',
	WelcomeOpeningViewed: 'welcome.opening.viewed',
	WelcomeSoundPlayed: 'welcome.sound.played',
	WelcomeHeroViewed: 'welcome.hero.viewed',
	OnboardingStarted: 'onboarding.started',
	AuthStarted: 'auth.started',
	AuthFailed: 'auth.failed',
	AccountDeleted: 'account.deleted',
	AccountLoadFailed: 'account.load_failed',
	BrowserHandoffShown: 'browser_handoff.shown',
	BrowserHandoffChosen: 'browser_handoff.chosen',
	TimetableFirstShown: 'timetable.first_shown',
	FollowLimitShown: 'follow_limit.shown',
	FollowPlanChosen: 'follow_plan.chosen',
	ArtistFollowGuest: 'artist.follow.guest',
	ArtistUnfollowGuest: 'artist.unfollow.guest',
	ArtistHypeChangeGuest: 'artist.hype_change.guest',
	OnboardingTimetableReady: 'onboarding.timetable.ready',
	GuestFollowsMerged: 'guest.follows.merged',
	NotificationPermissionResult: 'notification.permission.result',
	PromptCardShown: 'prompt_card.shown',
	PromptCardDismissed: 'prompt_card.dismissed',
	PwaInstallAnswered: 'pwa.install.answered',
	PwaInstalled: 'pwa.installed',
	ConcertSourceClicked: 'concert.source.clicked',
	ConcertCalendarAdded: 'concert.calendar.added',
	ConcertShared: 'concert.shared',
	AppShared: 'app.shared',
	TimetableShared: 'timetable.shared',
	TierShared: 'tier.shared',
	DisplayNameChanged: 'display_name.changed',
	SharePreviewOpened: 'share.preview.opened',
	TicketImageShared: 'ticket.image.shared',
	HomeAreaPromptShown: 'home_area.prompt.shown',
	HomeAreaChosen: 'home_area.chosen',
	MyArtistsViewChanged: 'my_artists.view.changed',
	NotificationOpened: 'notification.opened',
	NotificationDismissed: 'notification.dismissed',
	WebVitals: 'web.vitals',
	LongAnimationFrame: 'perf.long_animation_frame',
	SlowInteraction: 'perf.slow_interaction',
	RpcCallTelemetry: 'perf.rpc_call_telemetry',
	DiscoveryReveal: 'perf.discovery_reveal',
	DiscoveryFrames: 'perf.discovery_frames',
	GuideShown: 'guide.shown',
	GuideActed: 'guide.acted',
	GuideDismissed: 'guide.dismissed',
	EmailVerificationOpened: 'email_verification.opened',
	EmailVerificationDismissed: 'email_verification.dismissed',
	EmailVerificationVerified: 'email_verification.verified',
	QuestTicketShown: 'quest.ticket.shown',
	QuestTicketOpened: 'quest.ticket.opened',
	QuestTicketDeclined: 'quest.ticket.declined',
	QuestCompleted: 'quest.completed',
} as const satisfies Record<string, string>

/** The union of every valid event-name literal. */
export type EventName = (typeof Events)[keyof typeof Events]

/**
 * Maps each event-name literal to its required property shape. Adding an
 * entry to `Events` requires adding a matching key here; the `satisfies`
 * clause on the line below verifies coverage at compile time.
 */
export type EventPropsMap = {
	'artist.search': ArtistSearchProps
	'concert.detail.viewed': ConcertDetailViewedProps
	'ticket.lottery.entry.started': TicketLotteryEntryStartedProps
	'ticket.lottery.entry.submitted': TicketLotteryEntrySubmittedProps
	'ticket.purchase.initiated': TicketPurchaseInitiatedProps
	'checkout.step.viewed': CheckoutStepViewedProps
	'welcome.opening.viewed': WelcomeOpeningViewedProps
	'welcome.sound.played': WelcomeSoundPlayedProps
	'welcome.hero.viewed': WelcomeHeroViewedProps
	'onboarding.started': OnboardingStartedProps
	'auth.started': AuthStartedProps
	'auth.failed': AuthFailedProps
	'account.deleted': AccountDeletedProps
	'account.load_failed': AccountLoadFailedProps
	'browser_handoff.shown': BrowserHandoffShownProps
	'browser_handoff.chosen': BrowserHandoffChosenProps
	'timetable.first_shown': TimetableFirstShownProps
	'follow_limit.shown': FollowLimitShownProps
	'follow_plan.chosen': FollowPlanChosenProps
	'artist.follow.guest': ArtistFollowGuestProps
	'artist.unfollow.guest': ArtistUnfollowGuestProps
	'artist.hype_change.guest': ArtistHypeChangeGuestProps
	'onboarding.timetable.ready': OnboardingTimetableReadyProps
	'guest.follows.merged': GuestFollowsMergedProps
	'notification.permission.result': NotificationPermissionResultProps
	'prompt_card.shown': PromptCardShownProps
	'prompt_card.dismissed': PromptCardDismissedProps
	'pwa.install.answered': PwaInstallAnsweredProps
	'pwa.installed': PwaInstalledProps
	'concert.source.clicked': ConcertSourceClickedProps
	'concert.calendar.added': ConcertCalendarAddedProps
	'concert.shared': ConcertSharedProps
	'app.shared': AppSharedProps
	'timetable.shared': TimetableSharedProps
	'tier.shared': TierSharedProps
	'display_name.changed': DisplayNameChangedProps
	'share.preview.opened': SharePreviewOpenedProps
	'ticket.image.shared': TicketImageSharedProps
	'home_area.prompt.shown': HomeAreaPromptShownProps
	'home_area.chosen': HomeAreaChosenProps
	'my_artists.view.changed': MyArtistsViewChangedProps
	'notification.opened': NotificationOpenedProps
	'notification.dismissed': NotificationDismissedProps
	'web.vitals': WebVitalsProps
	'perf.long_animation_frame': LongAnimationFrameProps
	'perf.slow_interaction': SlowInteractionProps
	'perf.rpc_call_telemetry': RpcCallTelemetryProps
	'perf.discovery_reveal': DiscoveryRevealProps
	'perf.discovery_frames': DiscoveryFramesProps
	'guide.shown': GuideShownProps
	'guide.acted': GuideActedProps
	'guide.dismissed': GuideDismissedProps
	'email_verification.opened': EmailVerificationOpenedProps
	'email_verification.dismissed': EmailVerificationDismissedProps
	'email_verification.verified': EmailVerificationVerifiedProps
	'quest.ticket.shown': QuestProps
	'quest.ticket.opened': QuestProps
	'quest.ticket.declined': QuestProps
	'quest.completed': QuestCompletedProps
}

/**
 * Compile-time coverage guarantee: every `EventName` literal MUST appear as
 * a key in `EventPropsMap`. Adding an entry to `Events` without extending
 * `EventPropsMap` makes this assignment fail to typecheck.
 */
const _eventPropsMapCoverage = {} as EventPropsMap satisfies Record<
	EventName,
	unknown
>
void _eventPropsMapCoverage

/**
 * Given an event name literal, returns the required property shape. Use in
 * the typed capture signature:
 *
 *   capture<E extends EventName>(name: E, props: EventProps<E>): void
 */
export type EventProps<E extends EventName> = EventPropsMap[E]
