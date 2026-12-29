import { Registration } from 'aurelia'
import { vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import { IFreshSignInService } from '../../src/services/fresh-sign-in-service'

/**
 * What the email verification sheet in Settings needs, for the specs that
 * render Settings for something else: it stays closed.
 */
export function emailVerificationSheetFakes() {
	return [
		Registration.instance(IEmailVerificationRpcClient, {}),
		Registration.instance(IFreshSignInService, { discard: vi.fn() }),
	]
}
