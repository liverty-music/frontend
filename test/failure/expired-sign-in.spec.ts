import { EventAggregator, IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	type SessionEndReason,
	SignedOut,
} from '../../shared/services/events/signed-out'
import { Snack } from '../../shared/ui/snack-bar/snack'
import { isSignInExpired } from '../../src/adapter/storage/expired-sign-in-storage'
import { IExpiredSignIn } from '../../src/failure/expired-sign-in'
import { IFailureSnack } from '../../src/failure/failure-snack'
import { IAuthService } from '../../src/services/auth-service'
import { createTestContainer } from '../helpers/create-container'
import { createMockAuth } from '../helpers/mock-auth'

/** The app's start with what `sessionStorage` holds, and the snacks it tells. */
function start({ isAuthenticated = false } = {}) {
	const auth = createMockAuth({ isAuthenticated })
	const failureSnack = { show: vi.fn(), tell: vi.fn() }
	const ea = new EventAggregator()
	const snacks: Snack[] = []
	ea.subscribe(Snack, (snack) => snacks.push(snack))
	const sut = createTestContainer(
		Registration.instance(IEventAggregator, ea),
		Registration.instance(IAuthService, auth),
		Registration.instance(IFailureSnack, failureSnack),
	).get(IExpiredSignIn)
	return {
		sut,
		auth,
		failureSnack,
		snacks,
		end: (reason: SessionEndReason) => ea.publish(new SignedOut(reason)),
	}
}

describe('ExpiredSignIn', () => {
	beforeEach(() => sessionStorage.clear())
	afterEach(() => window.history.replaceState(null, '', '/'))

	it('tells an expiry of the last document', async () => {
		start().end('forced')

		const next = start()
		await next.sut.watch()
		expect(next.snacks.map((s) => [s.message, s.detail, s.durationMs])).toEqual(
			[
				[
					'failure.signInExpired.title',
					'failure.signInExpired.body',
					Number.POSITIVE_INFINITY,
				],
			],
		)
	})

	// The app ends one session as rejected, then as forced, and opens Welcome in
	// a new document, which has to know of it.
	it('tells an end reported twice once, and keeps it for the next document', async () => {
		const app = start({ isAuthenticated: true })
		await app.sut.watch()
		app.end('rejected')
		app.end('forced')

		expect(app.snacks).toHaveLength(1)
		expect(isSignInExpired()).toBe(true)
	})

	it.each(['signed_out', 'deleted', 'account_switch', 'elsewhere'] as const)(
		'says nothing when the session ended for %s',
		async (reason) => {
			const app = start({ isAuthenticated: true })
			await app.sut.watch()
			app.end(reason)
			expect(app.snacks).toEqual([])
			expect(isSignInExpired()).toBe(false)
		},
	)

	it('is over once the snack is dismissed', async () => {
		const app = start()
		await app.sut.watch()
		app.end('rejected')
		app.snacks[0].options?.onDismiss?.()
		expect(isSignInExpired()).toBe(false)
	})

	it('is over at the return from a sign-in', async () => {
		start().end('forced')
		window.history.replaceState(null, '', '/auth/callback')
		const next = start()
		await next.sut.watch()
		expect(next.snacks).toEqual([])
		expect(isSignInExpired()).toBe(false)
	})

	it('tells a sign-in that could not start', async () => {
		const app = start()
		const err = new Error('no provider')
		app.auth.signIn.mockRejectedValue(err)
		await app.sut.watch()
		app.end('forced')
		app.snacks[0].action?.callback()
		await vi.waitFor(() =>
			expect(app.failureSnack.show).toHaveBeenCalledWith(
				'welcome.error.login',
				err,
			),
		)
	})
})
