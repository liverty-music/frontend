import type { PostHog } from 'posthog-js'

import type { LandingVisit } from '../../adapter/storage/landing-visit-storage'

/** The campaign and ad click keys of OpenSpec `global/analytics`. */
const CAMPAIGN_KEYS = [
	'utm_source',
	'utm_medium',
	'utm_campaign',
	'utm_content',
	'utm_term',
	'gclid',
	'gbraid',
	'wbraid',
	'twclid',
]

/** The SDK's own limit for each of these two values in its cookie. */
const COOKIE_FIELD_LIMIT = 1000

/**
 * Gives the SDK the arrival it did not see. posthog-js reads campaign values
 * and the person's first address from the address bar at its first capture,
 * and the app loads it late: by then the fan may be on another screen, or back
 * from hosted login. Call after `init` and before anything is captured.
 *
 * `first` is the earliest arrival of this tab that has not been reported;
 * `current` is this page load's.
 */
export function registerLandingVisit(
	posthog: PostHog,
	first: LandingVisit,
	current: LandingVisit,
): void {
	const latest = campaignOf(current.url)
	// On every event of the visit.
	posthog.register_for_session(
		Object.keys(latest).length > 0 ? latest : campaignOf(first.url),
	)
	// The person's first values (`$initial_*`). posthog-js has no option for
	// them: it stores this property once, at its first capture, so storing it
	// first is what makes the arrival win. A device that already has it keeps
	// it. `page-view.spec.ts` runs the real SDK against this.
	posthog.register_once({
		$initial_person_info: {
			r: fitCookie(first.referrer || '$direct'),
			u: fitCookie(first.url),
		},
	})
}

/** The campaign and click values the address carries. */
function campaignOf(url: string): Record<string, string> {
	const query = new URL(url).searchParams
	const values: Record<string, string> = {}
	for (const key of CAMPAIGN_KEYS) {
		const value = query.get(key)
		if (value) values[key] = value
	}
	return values
}

/** Cuts a value to what it takes URI-encoded, as the cookie stores it. */
function fitCookie(value: string): string {
	let cut = value.slice(0, COOKIE_FIELD_LIMIT)
	while (encodeURIComponent(cut.toWellFormed()).length > COOKIE_FIELD_LIMIT) {
		cut = cut.slice(0, -20)
	}
	return cut
}
