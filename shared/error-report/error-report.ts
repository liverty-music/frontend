/**
 * The error report that the start guard sends to PostHog in place of its SDK:
 * for a start that failed, and for an error of a fan with analytics off
 * (OpenSpec `global/app-shell` "A failed start is reported to the team" and
 * `global/error-banner` "The report of a fan with analytics off identifies
 * nobody"; change `report-bootstrap-failures`, design D2, D6 and D8). The guard
 * is a script of its own, so the app reaches its sender through `window`.
 */

/** PostHog's ingestion host when `/config.json` names none. */
export const DEFAULT_POSTHOG_API_HOST = 'https://eu.i.posthog.com'

/** What a report says of the error beside the error itself. */
export interface ErrorReportAbout {
	/** Where it was caught: `entry_script_error` or `bootstrap_error` for a failed start. */
	error_source: string
	/** The Error ID, for an error of the running app. */
	error_id?: string
}

/** PostHog and the release, as the running app has them from `/config.json`. */
export interface ErrorReportTarget {
	apiHost: string
	projectKey: string
	release?: string
}

/**
 * Sends one report; true once PostHog accepted it. Never throws or rejects: a
 * rejection would come back as another error to report. Without `target` the
 * page's own `<meta>` elements name PostHog (design D1).
 */
export type SendErrorReport = (
	error: unknown,
	about: ErrorReportAbout,
	target?: ErrorReportTarget,
) => Promise<boolean>

declare global {
	interface Window {
		__sendErrorReport?: SendErrorReport
	}
}
