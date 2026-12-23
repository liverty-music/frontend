import { ErrorResponse, ErrorTimeout } from 'oidc-client-ts'

import type { AuthFailureKind } from '../../services/analytics-events'

/** Which kind of failure ended a sign-in callback, for usage analytics. */
export function authFailureKind(error: unknown): AuthFailureKind {
	// Hosted login, or the token endpoint, answered with an OAuth error.
	if (error instanceof ErrorResponse) return 'rejected'
	// `fetch` rejects with a TypeError when the request never got an answer.
	if (error instanceof ErrorTimeout || error instanceof TypeError) {
		return 'network'
	}
	// The callback was opened without the state of a sign-in this tab started
	// (a reload, a bookmark, cleared storage).
	if (error instanceof Error && error.message.includes('No matching state')) {
		return 'state_missing'
	}
	return 'other'
}
