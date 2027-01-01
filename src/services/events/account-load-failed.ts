/** Why the User could not be loaded. */
export type AccountLoadErrorKind =
	'unavailable' | 'already_exists' | 'failed_precondition' | 'other'

/** Whether the load followed a sign-in in this page load, or a start. */
export type AccountLoadMoment = 'sign_in' | 'start'

/** Published at the first failed load of the User in a session. */
export class AccountLoadFailed {
	constructor(
		public readonly kind: AccountLoadErrorKind,
		public readonly during: AccountLoadMoment,
	) {}
}
