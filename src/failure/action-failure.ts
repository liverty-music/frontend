import { failureCause } from './failure-cause'

/** What the fan is told about an action that failed, as catalog keys. */
export interface ActionFailure {
	/** What could not be done, such as `myArtists.failedHype`. */
	readonly what: string
	/** Values for `what`. */
	readonly params?: Readonly<Record<string, unknown>>
	/** Why, or null when `what` says all there is to say. */
	readonly reason: string | null
}

/**
 * What to tell about an action that failed with `err`. Two failures have no
 * second line: one without an error, whose `what` already is the reason, and
 * one the device itself refused (its share sheet, its notifications), which
 * the browser throws as a DOMException and which none of the causes explains.
 */
export function actionFailure(
	what: string,
	err?: unknown,
	params?: Readonly<Record<string, unknown>>,
): ActionFailure {
	return { what, params, reason: reasonOf(err) }
}

function reasonOf(err: unknown): string | null {
	if (err === undefined || err instanceof DOMException) return null
	const cause = failureCause(err)
	// The title of "service" speaks of showing content, which no action does.
	return cause === 'service'
		? 'failure.service.reason'
		: `failure.${cause}.title`
}
