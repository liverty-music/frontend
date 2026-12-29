import { IEventAggregator, Registration } from 'aurelia'
import { ErrorResponse, UserManager } from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	EMAIL_VERIFICATION_RESUME_TTL_MS,
	loadEmailVerificationResume,
	saveEmailVerificationResume,
} from '../../src/adapter/storage/email-verification-storage'
import { PasskeysCallbackRoute } from '../../src/routes/passkeys-callback/passkeys-callback-route'
import { IAuthService } from '../../src/services/auth-service'
import { IEmailVerificationPrompt } from '../../src/services/email-verification-prompt'
import { SignedOut } from '../../src/services/events/signed-out'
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
const CHECKOUT = '/concerts/c-1/checkout?sale=s-1'
const NEW = 'new@example.com'

/**
 * The sign-in the sheet's address step asks for, on the app's side: the real
 * FreshSignInService over a stand-in oidc-client-ts UserManager, the callback
 * route and the prompt that opens the sheet again.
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
	})

	const freshSignIn = () => container.get(IFreshSignInService)
	const prompt = () => container.get(IEmailVerificationPrompt)
	const callback = () => container.invoke(PasskeysCallbackRoute)

	/** What the sheet does when the fan sends an address too long after sign-in. */
	async function leave(path: string): Promise<void> {
		saveEmailVerificationResume({ email: NEW, source: 'payment', path })
		await freshSignIn().start('emailVerification', { returnPath: path })
	}

	it(`@spec ${SPEC} "From a checkout"`, async () => {
		await leave(CHECKOUT)
		manager.signInAs(FAN_SUB)

		expect(await callback().canLoad()).toBe(CHECKOUT)

		void prompt().resume(CHECKOUT)
		await Promise.resolve()
		await Promise.resolve()
		expect(prompt().request).toEqual({
			source: 'payment',
			resume: { email: NEW },
		})
		expect(loadEmailVerificationResume()).toBeNull()
	})

	it.each(['https://example.com', '//example.com'])(
		`@spec ${SPEC} "Place outside the app" (%s)`,
		async (place) => {
			await freshSignIn().start('emailVerification', {
				returnPath: '/settings',
			})
			// The request state is altered on the way.
			manager.signinRedirect.mock.lastCall![0]!.state = {
				returnTo: 'emailVerification',
				returnPath: place,
			}
			await manager.signinRedirect(manager.signinRedirect.mock.lastCall![0])
			manager.signInAs(FAN_SUB)

			expect(await callback().canLoad()).toBe('/')
		},
	)

	it('goes back to the screen with the refusal of another account', async () => {
		await leave('/settings')
		manager.signInAs('zitadel-user-2')

		expect(await callback().canLoad()).toBe('/settings')

		void prompt().resume('/settings')
		await Promise.resolve()
		await Promise.resolve()
		expect(prompt().request?.resume).toEqual({
			email: NEW,
			failure: 'otherAccount',
		})
		expect(freshSignIn().sessionFor('emailVerification')).toBeNull()
	})

	it('goes back to the screen when the hosted login returns an error', async () => {
		await leave('/settings')
		manager.signinCallback.mockRejectedValueOnce(
			new ErrorResponse({
				error: 'access_denied',
				userState: { returnTo: 'emailVerification', returnPath: '/settings' },
			}),
		)

		expect(await callback().canLoad()).toBe('/settings')
		expect(loadEmailVerificationResume()?.failure).toBe('failed')
	})

	it('opens nothing on another screen, or once the stored sheet has expired', async () => {
		await leave('/settings')

		await prompt().resume('/timetable')
		expect(prompt().request).toBeNull()

		vi.spyOn(Date, 'now').mockReturnValue(
			new Date().getTime() + EMAIL_VERIFICATION_RESUME_TTL_MS + 1,
		)
		await prompt().resume('/settings')
		expect(prompt().request).toBeNull()
		vi.restoreAllMocks()
	})

	it('forgets the stored sheet and closes on sign-out', async () => {
		await leave('/settings')
		const outcome = prompt().open('settings')

		container.get(IEventAggregator).publish(new SignedOut())

		expect(await outcome).toBe('closed')
		expect(prompt().request).toBeNull()
		expect(loadEmailVerificationResume()).toBeNull()
	})
})
