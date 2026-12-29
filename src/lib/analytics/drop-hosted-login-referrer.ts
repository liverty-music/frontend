import type { AnalyticsEventLike } from '../../../shared/analytics/strip-own-url-query'

/**
 * Removes every referrer that names hosted login from an analytics event, so
 * the way back from sign-up or sign-in never reads as where the fan came from
 * (OpenSpec `global/analytics`, "First campaign survives sign-up"). The SDK
 * normally keeps the referrer of the visit's first page, but when it first
 * loads on the way back, that referrer is hosted login's.
 *
 * Pure: the event is not mutated; a copy is returned.
 */
export function dropHostedLoginReferrer<T extends AnalyticsEventLike>(
	event: T | null,
	issuer: string,
): T | null {
	if (event === null) return null
	const host = new URL(issuer).host
	const out: AnalyticsEventLike = { ...event }
	if (event.properties) out.properties = withoutHost(event.properties, host)
	if (event.$set) out.$set = withoutHost(event.$set, host)
	if (event.$set_once) out.$set_once = withoutHost(event.$set_once, host)
	return out as T
}

/**
 * `$referrer`, `$referring_domain` and their `$initial_` and `$session_entry_`
 * forms.
 */
const REFERRER_KEY = /referrer$|referring_domain$/

function withoutHost(
	record: Record<string, unknown>,
	host: string,
): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(record)
			.filter(([key, value]) => !(REFERRER_KEY.test(key) && names(value, host)))
			.map(([key, value]) => [
				key,
				// The SDK nests person properties inside an event's properties.
				isPlainObject(value) ? withoutHost(value, host) : value,
			]),
	)
}

/** True when `value` is the host itself or an address on it. */
function names(value: unknown, host: string): boolean {
	if (typeof value !== 'string') return false
	if (value === host) return true
	try {
		return new URL(value).host === host
	} catch {
		return false
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return (
		value !== null &&
		typeof value === 'object' &&
		Object.getPrototypeOf(value) === Object.prototype
	)
}
