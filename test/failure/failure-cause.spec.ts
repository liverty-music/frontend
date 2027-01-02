import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'

import { accountCause, failureCause } from '../../src/failure/failure-cause'

const SPEC = 'components/infrastructure/fan/web/global/error-messages'

/** What connect-web throws when `fetch` got no answer: Unknown, with its error. */
const unanswered = (message = 'Failed to fetch') =>
	ConnectError.from(new TypeError(message))

describe('failureCause', () => {
	it(`@spec ${SPEC} "The device has no connection"`, () => {
		expect(failureCause(unanswered(), false)).toBe('offline')
	})

	it(`@spec ${SPEC} "The device says it is connected"`, () => {
		expect(failureCause(unanswered(), true)).toBe('noAnswer')
	})

	it(`@spec ${SPEC} "No answer in time"`, () => {
		const late = new ConnectError('timed out', Code.DeadlineExceeded)
		expect(failureCause(late, true)).toBe('noAnswer')
	})

	it.each([true, false])(
		`@spec ${SPEC} "Too many calls" (connected: %s)`,
		(onLine) => {
			const refused = new ConnectError('slow down', Code.ResourceExhausted)
			expect(failureCause(refused, onLine)).toBe('tooMany')
		},
	)

	it.each([
		['Unavailable', new ConnectError('upstream', Code.Unavailable)],
		['Internal', new ConnectError('boom', Code.Internal)],
		['an answer without its field', new Error('no user in the response')],
		['a bug', new TypeError("undefined is not an object (evaluating 'a.b')")],
		['no error object', undefined],
	])(`@spec ${SPEC} "Any other failure" (%s)`, (_name, err) => {
		// The device says offline, but an answer came.
		expect(failureCause(err, false)).toBe('service')
	})

	it.each([
		'Failed to fetch',
		'Load failed',
		'Failed to fetch dynamically imported module: https://x/a.js',
		'Importing a module script failed.',
	])('reads "%s" of the browsers as no answer', (message) => {
		expect(failureCause(new TypeError(message), true)).toBe('noAnswer')
	})

	it('finds the lost request inside the error of a client', () => {
		const wrapped = new Error('Could not list', { cause: unanswered() })
		expect(failureCause(wrapped, false)).toBe('offline')
	})
})

describe('accountCause', () => {
	it.each([
		['already_exists', 'accountTaken'],
		['failed_precondition', 'accountRemoved'],
		['unavailable', null],
	] as const)('reads %s as %s', (kind, cause) => {
		expect(accountCause(kind)).toBe(cause)
	})
})
