import {
	createDefaultStackParser,
	DOMExceptionCoercer,
	ErrorCoercer,
	ErrorEventCoercer,
	ErrorPropertiesBuilder,
	EventCoercer,
	ObjectCoercer,
	PrimitiveCoercer,
	PromiseRejectionEventCoercer,
	StringCoercer,
} from '@posthog/core/error-tracking'

import { redactSecrets } from '../analytics/redact-secrets'
import { releaseIdOf } from '../analytics/release-id'
import {
	stripOwnQueriesInText,
	stripUrl,
} from '../analytics/strip-own-url-query'
import {
	DEFAULT_POSTHOG_API_HOST,
	type SendErrorReport,
} from '../error-report/error-report'
import { isInstalledApp } from '../utils/is-installed-app'

/** One page sends at most this many reports within {@link REPORT_WINDOW_MS}. */
const MAX_REPORTS = 10
const REPORT_WINDOW_MS = 60_000

/**
 * The one path of the app that names a record of one fan (`orders/:orderId`);
 * the ID of a concert names a public Event.
 */
const ORDER_ID = /(\/orders\/)[^/?#\s'"]+/g

/** `text` without the ID of an order. */
function withoutOrderId(text: string): string {
	return text.replace(ORDER_ID, '$1:orderId')
}

/** A value Caddy's template wrote into the page from `/config.json` (design D1). */
function metaContent(name: string): string | undefined {
	return (
		document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ||
		undefined
	)
}

/**
 * The sender of the error report. The report identifies nobody: a new random
 * ID each time, no steps, no trace ID, and the address without its query,
 * whose `artists` names the artists the fan picked, and without the ID of an
 * order (design D6).
 */
export function createErrorReporter(): SendErrorReport {
	// The coercers and the parser of the SDK's own reports, so that PostHog
	// groups an error the same way and matches its frames with the source maps.
	const builder = new ErrorPropertiesBuilder(
		[
			new DOMExceptionCoercer(),
			new PromiseRejectionEventCoercer(),
			new ErrorEventCoercer(),
			new ErrorCoercer(),
			new EventCoercer(),
			new ObjectCoercer(),
			new StringCoercer(),
			new PrimitiveCoercer(),
		],
		createDefaultStackParser(),
	)
	/** When the last {@link MAX_REPORTS} reports were sent. */
	const sentAt: number[] = []

	return async (error, about, target) => {
		try {
			const apiHost =
				target?.apiHost ??
				metaContent('posthog-api-host') ??
				DEFAULT_POSTHOG_API_HOST
			const projectKey =
				target?.projectKey ?? metaContent('posthog-project-key')
			// An automated browser sends nothing, as with the SDK.
			if (!projectKey || navigator.webdriver) return false

			const now = Date.now()
			if (sentAt.length === MAX_REPORTS && now - sentAt[0] < REPORT_WINDOW_MS) {
				return false
			}
			sentAt.push(now)
			if (sentAt.length > MAX_REPORTS) sentAt.shift()

			const built = builder.buildFromUnknown(error, {
				mechanism: { handled: false },
			})
			const properties = {
				$exception_level: built.$exception_level,
				$exception_list: built.$exception_list.map((exception) => ({
					...exception,
					// Queries first: redacting a token also takes the `?` before it.
					value: withoutOrderId(
						redactSecrets(
							stripOwnQueriesInText(String(exception.value), location.origin),
						),
					),
					...(exception.stacktrace && {
						stacktrace: {
							...exception.stacktrace,
							frames: exception.stacktrace.frames?.map((frame) => ({
								...frame,
								// A frame of the page itself carries the page's query.
								filename:
									frame.filename &&
									withoutOrderId(stripUrl(frame.filename, location.origin)),
							})),
						},
					}),
				})),
				error_source: about.error_source,
				error_id: about.error_id,
				release_version: target?.release ?? metaContent('release-version'),
				$release_id: releaseIdOf(document),
				$current_url: withoutOrderId(stripUrl(location.href, location.origin)),
				has_ref: new URLSearchParams(location.search).has('ref'),
				display_mode: isInstalledApp() ? 'standalone' : 'browser',
				$raw_user_agent: navigator.userAgent,
				$process_person_profile: false,
				// PostHog derives a country and city from the sender's address
				// before it discards it, unless the event says not to.
				$geoip_disable: true,
			}
			const response = await fetch(`${apiHost.replace(/\/$/, '')}/i/v0/e/`, {
				method: 'POST',
				// Outlives the page: a fan reloads an error screen at once.
				keepalive: true,
				credentials: 'omit',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					api_key: projectKey,
					event: '$exception',
					distinct_id: crypto.randomUUID(),
					timestamp: new Date(now).toISOString(),
					properties,
				}),
			})
			return response.ok
		} catch {
			return false
		}
	}
}
