import { Registration } from 'aurelia'
import { ErrorResponse, UserManager } from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	EMAIL_VERIFICATION_RESUME_TTL_MS,
	loadEmailVerificationResume,
	saveEmailVerificationResume,
} from '../../src/adapter/storage/email-verification-storage'
import { PasskeysCallbackRoute } from '../../src/routes/passkeys-callback/passkeys-callback-route'
import { IAuthService } from '../../src/services/auth-service'
import {
	FreshSignInService,
	IFreshSignInService,
} from '../../src/services/fresh-sign-in-service'
import { createTestContainer } from '../helpers/create-container'
import { mockFreshSignInUserManager } from '../helpers/mock-fresh-sign-in-user-manager'

vi.mock('oidc-client-ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('oidc-client-ts')>()
	return { ...actual, UserManager: vi.fn() }
})

const SPEC = 'components/infrastructure/fan/web/global/email-verification-sheet'

const FAN_SUB = 'zitadel-user-1'
const NEW = 'new@example.com'

/**
 * The sign-in the sheet's address step asks for, on the app's side: the real
 * FreshSignInService over a stand-in oidc-client-ts UserManager, and the
 * callback route that leads back to Settings.
 */
describe('email verification: back from the sign-in for another address', () => {
	let manager: ReturnType<typeof mockFreshSignInUserManager>
	let container: ReturnType<typeof createTestContainer>

	beforeEach(() => {
		vi.mocked(UserManager).mockReset()
		manager = mockFreshSignInUserManager()
		container = createTestContainer(
			Registration.instance(IAuthService, {
				isAuthenticated: true,
				ready: Promise.resolve(),
				user: { profile: { sub: FAN_SUB } },
			}),
		)
		container.register(FreshSignInService)
	})

	afterEach(() => {
		sessionStorage.clear()
		vi.restoreAllMocks()
	})

	const freshSignIn = () => container.get(IFreshSignInService)
	const callback = () => container.invoke(PasskeysCallbackRoute)

	/** What the sheet does when the fan sends an address too long after sign-in. */
	async function leave(): Promise<void> {
		saveEmailVerificationResume({ email: NEW })
		await freshSignIn().start('emailVerification')
	}

	it(`@spec ${SPEC} "Back in Settings"`, async () => {
		await leave()
		manager.signInAs(FAN_SUB)

		expect(await callback().canLoad()).toBe('/settings')

		// Settings opens the sheet with these, and the sheet sends with this.
		expect(loadEmailVerificationResume()).toEqual({ email: NEW })
		expect(freshSignIn().sessionFor('emailVerification')).not.toBeNull()
	})

	it('goes back to Settings with the refusal of another account', async () => {
		await leave()
		manager.signInAs('zitadel-user-2')

		expect(await callback().canLoad()).toBe('/settings')

		expect(loadEmailVerificationResume()).toEqual({
			email: NEW,
			failure: 'otherAccount',
		})
		expect(freshSignIn().sessionFor('emailVerification')).toBeNull()
	})

	it('goes back to Settings when the hosted login returns an error', async () => {
		await leave()
		manager.signinCallback.mockRejectedValueOnce(
			new ErrorResponse({
				error: 'access_denied',
				userState: { returnTo: 'emailVerification' },
			}),
		)

		expect(await callback().canLoad()).toBe('/settings')
		expect(loadEmailVerificationResume()?.failure).toBe('failed')
	})

	it('drops a stored sheet once it has expired', async () => {
		await leave()

		vi.spyOn(Date, 'now').mockReturnValue(
			new Date().getTime() + EMAIL_VERIFICATION_RESUME_TTL_MS + 1,
		)

		expect(loadEmailVerificationResume()).toBeNull()
	})
})
