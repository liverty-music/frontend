/**
 * What Zitadel answers when it refuses a refresh token that was used, revoked
 * or has expired. Recorded from production (v4.23.2) on 2027-01-02: the error is
 * `invalid_request`, not the `invalid_grant` of RFC 6749.
 */
export const REFUSED_REFRESH = {
	status: 400,
	json: {
		error: 'invalid_request',
		error_description: 'Errors.OIDCSession.RefreshTokenInvalid',
	},
}
