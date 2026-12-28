import { Code, ConnectError } from '@connectrpc/connect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SessionRejectedError } from '../../shared/services/auth-service'
import {
	createFanAuthInterceptor,
	createRetryInterceptor,
} from '../../src/services/connect-error-router'
import { createMockAuth } from '../helpers/mock-auth'

function makeRequest() {
	return {
		header: new Headers(),
		signal: new AbortController().signal,
		service: { typeName: 'TestService' },
		method: { name: 'TestMethod' },
	} as any
}

describe('createFanAuthInterceptor', () => {
	let mockAuth: ReturnType<typeof createMockAuth>

	beforeEach(() => {
		mockAuth = createMockAuth()
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it("sends the auth service's token", async () => {
		const next = vi.fn().mockResolvedValue({ message: 'ok' })
		mockAuth.getAccessToken = vi.fn().mockResolvedValue('valid-token')
		const req = makeRequest()

		await createFanAuthInterceptor(mockAuth as any)(next)(req)

		expect(req.header.get('Authorization')).toBe('Bearer valid-token')
	})

	it('sends no token without a session', async () => {
		const next = vi.fn().mockResolvedValue({ message: 'ok' })
		const req = makeRequest()

		await createFanAuthInterceptor(mockAuth as any)(next)(req)

		expect(req.header.has('Authorization')).toBe(false)
	})

	it('recovers a request sent while the app still restores the session at boot', async () => {
		const next = vi
			.fn()
			.mockRejectedValueOnce(new ConnectError('exp', Code.Unauthenticated))
			.mockResolvedValue({ message: 'ok' })
		mockAuth.user = null
		mockAuth.getAccessToken = vi.fn().mockImplementation(async () => {
			mockAuth.user = { access_token: 'stored-token' } as any
			return 'stored-token'
		})
		mockAuth.renewSession = vi
			.fn()
			.mockResolvedValue({ access_token: 'new-token' })
		const req = makeRequest()

		await createFanAuthInterceptor(mockAuth as any)(next)(req)

		expect(req.header.get('Authorization')).toBe('Bearer new-token')
	})

	describe('when the provider rejects the renewal before a request', () => {
		/** Clears the user, as AuthService does, and rejects. */
		const rejectRenewal = async () => {
			mockAuth.user = null
			throw new SessionRejectedError()
		}

		it('forces re-auth instead of sending the request', async () => {
			// @spec stories/maintain-authenticated-session "Refresh token rejected before a request"
			const next = vi.fn()
			mockAuth.user = { access_token: 'expired' } as any
			mockAuth.getAccessToken = vi.fn().mockImplementation(rejectRenewal)

			await expect(
				createFanAuthInterceptor(mockAuth as any)(next)(makeRequest()),
			).rejects.toMatchObject({ code: Code.Unauthenticated })

			expect(next).not.toHaveBeenCalled()
			expect(mockAuth.prepareForcedReauth).toHaveBeenCalledTimes(1)
		})

		it('sends the request as a guest while the session is restored at boot', async () => {
			const next = vi.fn().mockResolvedValue({ message: 'ok' })
			mockAuth.user = null
			;(mockAuth as { restoring: boolean }).restoring = true
			mockAuth.getAccessToken = vi.fn().mockImplementation(rejectRenewal)
			const req = makeRequest()

			await createFanAuthInterceptor(mockAuth as any)(next)(req)

			expect(req.header.has('Authorization')).toBe(false)
			expect(mockAuth.prepareForcedReauth).not.toHaveBeenCalled()
		})

		it('forces re-auth after an offline start, which restores no user', async () => {
			mockAuth.user = null
			mockAuth.getAccessToken = vi.fn().mockImplementation(rejectRenewal)

			await expect(
				createFanAuthInterceptor(mockAuth as any)(vi.fn())(makeRequest()),
			).rejects.toMatchObject({ code: Code.Unauthenticated })

			expect(mockAuth.prepareForcedReauth).toHaveBeenCalledTimes(1)
		})

		it('answers an aborted request at once and still forces re-auth', async () => {
			let settle = () => {}
			mockAuth.user = { access_token: 'expired' } as any
			mockAuth.getAccessToken = vi.fn().mockImplementation(async () => {
				await new Promise<void>((done) => {
					settle = done
				})
				return rejectRenewal()
			})
			const controller = new AbortController()
			const deadline = new ConnectError('late', Code.DeadlineExceeded)

			const sent = createFanAuthInterceptor(mockAuth as any)(vi.fn())({
				...makeRequest(),
				signal: controller.signal,
			})
			controller.abort(deadline)
			await expect(sent).rejects.toBe(deadline)
			expect(mockAuth.prepareForcedReauth).not.toHaveBeenCalled()

			settle()
			await vi.waitFor(() =>
				expect(mockAuth.prepareForcedReauth).toHaveBeenCalledTimes(1),
			)
		})
	})

	it('should pass through successful requests', async () => {
		const response = { message: 'ok' }
		const next = vi.fn().mockResolvedValue(response)
		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		const result = await handler(makeRequest())

		expect(result).toBe(response)
		expect(next).toHaveBeenCalledTimes(1)
	})

	it('should retry with fresh token on Unauthenticated error', async () => {
		const response = { message: 'ok' }
		const next = vi
			.fn()
			.mockRejectedValueOnce(
				new ConnectError('unauthenticated', Code.Unauthenticated),
			)
			.mockResolvedValue(response)

		// auth.user must be truthy to attempt silent refresh
		mockAuth.user = { access_token: 'old-token' } as any
		mockAuth.renewSession = vi
			.fn()
			.mockResolvedValue({ access_token: 'new-token' })

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)
		const req = makeRequest()

		const result = await handler(req)

		expect(result).toBe(response)
		expect(mockAuth.renewSession).toHaveBeenCalledTimes(1)
		expect(req.header.get('Authorization')).toBe('Bearer new-token')
		expect(next).toHaveBeenCalledTimes(2)
	})

	it('should NOT retry a second time if the retried request also 401s', async () => {
		const next = vi
			.fn()
			.mockRejectedValue(
				new ConnectError('unauthenticated', Code.Unauthenticated),
			)

		mockAuth.user = { access_token: 'old-token' } as any
		mockAuth.renewSession = vi
			.fn()
			.mockResolvedValue({ access_token: 'new-token' })

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow()
		// Bounded to once: initial + exactly one retry, no loop.
		expect(next).toHaveBeenCalledTimes(2)
		expect(mockAuth.renewSession).toHaveBeenCalledTimes(1)
		// Retried-still-401 is treated as unrecoverable → forced re-auth cleanup.
		expect(mockAuth.prepareForcedReauth).toHaveBeenCalledTimes(1)
	})

	it('propagates a DeadlineExceeded abort from the retried request WITHOUT forcing sign-out', async () => {
		// Original 401 → refresh succeeds → the retried request is aborted by the
		// shared client-side call deadline (DeadlineExceeded), NOT still-401. That
		// is a timeout on a just-refreshed (presumed-valid) token, so it must
		// surface as-is and must NOT trigger the graceful forced-reauth path (which
		// would wrongly eject a healthy session on a slow network).
		const deadline = new ConnectError(
			'deadline exceeded',
			Code.DeadlineExceeded,
		)
		const next = vi
			.fn()
			.mockRejectedValueOnce(
				new ConnectError('unauthenticated', Code.Unauthenticated),
			)
			.mockRejectedValueOnce(deadline)

		mockAuth.user = { access_token: 'old-token' } as any
		mockAuth.renewSession = vi
			.fn()
			.mockResolvedValue({ access_token: 'new-token' })

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toBe(deadline)
		// initial + exactly one retry; the deadline abort is propagated.
		expect(next).toHaveBeenCalledTimes(2)
		expect(mockAuth.renewSession).toHaveBeenCalledTimes(1)
		// A timeout is not an auth failure → no forced sign-out.
		expect(mockAuth.prepareForcedReauth).not.toHaveBeenCalled()
	})

	it('should propagate Unauthenticated error for guest users without refresh', async () => {
		const error = new ConnectError('unauthenticated', Code.Unauthenticated)
		const next = vi.fn().mockRejectedValue(error)

		// auth.user is null (guest/onboarding mode)
		mockAuth.user = null

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
		expect(mockAuth.renewSession).not.toHaveBeenCalled()
	})

	it('keeps the session when the connection cuts off the renewal', async () => {
		// @spec stories/maintain-authenticated-session "Connection cuts off the refresh"
		const refused = new ConnectError('exp', Code.Unauthenticated)
		const next = vi.fn().mockRejectedValue(refused)
		mockAuth.user = { access_token: 'old-token' } as any
		mockAuth.renewSession = vi
			.fn()
			.mockRejectedValue(new TypeError('Failed to fetch'))

		await expect(
			createFanAuthInterceptor(mockAuth as any)(next)(makeRequest()),
		).rejects.toBe(refused)

		expect(next).toHaveBeenCalledTimes(1)
		expect(mockAuth.prepareForcedReauth).not.toHaveBeenCalled()
	})

	it('should force graceful re-auth and rethrow when token refresh fails', async () => {
		const next = vi
			.fn()
			.mockRejectedValue(
				new ConnectError('unauthenticated', Code.Unauthenticated),
			)

		// auth.user must be truthy to attempt silent refresh
		mockAuth.user = { access_token: 'old-token' } as any
		// Refresh fails (refresh token expired/invalid) → null
		mockAuth.renewSession = vi
			.fn()
			.mockRejectedValue(new SessionRejectedError())

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow()
		// Graceful forced logout: publishes SignedOut + preserves return-to.
		expect(mockAuth.prepareForcedReauth).toHaveBeenCalledTimes(1)
		// No second retry when refresh fails.
		expect(next).toHaveBeenCalledTimes(1)
		// window.location.href is set to '/welcome' (jsdom assignment not spied)
	})

	it('should re-throw non-Unauthenticated ConnectErrors', async () => {
		const error = new ConnectError('not found', Code.NotFound)
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
		expect(mockAuth.renewSession).not.toHaveBeenCalled()
	})

	it('should re-throw non-ConnectError errors', async () => {
		const error = new TypeError('network failure')
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createFanAuthInterceptor(mockAuth as any)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
	})

	// Note: the single-flight dedup guarantee moved into AuthService
	// (`renewSession`), which the interceptor delegates to. Concurrency is
	// covered by the AuthService single-flight test, not here.
})

describe('createRetryInterceptor', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	it('should pass through successful requests', async () => {
		const response = { message: 'ok' }
		const next = vi.fn().mockResolvedValue(response)
		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		const result = await handler(makeRequest())

		expect(result).toBe(response)
		expect(next).toHaveBeenCalledTimes(1)
	})

	it('should retry on Unavailable error with backoff', async () => {
		const response = { message: 'ok' }
		const next = vi
			.fn()
			.mockRejectedValueOnce(new ConnectError('unavailable', Code.Unavailable))
			.mockResolvedValue(response)

		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		const promise = handler(makeRequest())
		await vi.advanceTimersByTimeAsync(200) // first backoff: 200ms

		const result = await promise
		expect(result).toBe(response)
		expect(next).toHaveBeenCalledTimes(2)
	})

	it('should NOT retry on DeadlineExceeded error', async () => {
		const next = vi
			.fn()
			.mockRejectedValueOnce(
				new ConnectError('deadline', Code.DeadlineExceeded),
			)

		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(ConnectError)
		expect(next).toHaveBeenCalledTimes(1)
	})

	it('should throw after max retries exhausted', async () => {
		const error = new ConnectError('unavailable', Code.Unavailable)
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createRetryInterceptor(2)
		const handler = interceptor(next)

		const promise = handler(makeRequest()).catch((err) => err)
		// Advance past all backoff delays: 200ms + 400ms
		await vi.advanceTimersByTimeAsync(700)

		const result = await promise
		expect(result).toBeInstanceOf(ConnectError)
		expect(next).toHaveBeenCalledTimes(3) // initial + 2 retries
	})

	it('should not retry non-retryable errors', async () => {
		const error = new ConnectError('not found', Code.NotFound)
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
		expect(next).toHaveBeenCalledTimes(1)
	})

	it('should not retry non-ConnectError errors', async () => {
		const error = new TypeError('network error')
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
		expect(next).toHaveBeenCalledTimes(1)
	})

	it('should not retry a DeadlineExceeded error (client-side timeout)', async () => {
		// The shared transport's `defaultTimeoutMs` rejects a hung RPC with
		// DeadlineExceeded; the generic-retry interceptor must let it surface
		// rather than retrying into the already-elapsed deadline.
		const error = new ConnectError('deadline exceeded', Code.DeadlineExceeded)
		const next = vi.fn().mockRejectedValue(error)

		const interceptor = createRetryInterceptor(3)
		const handler = interceptor(next)

		await expect(handler(makeRequest())).rejects.toThrow(error)
		expect(next).toHaveBeenCalledTimes(1)
	})
})
