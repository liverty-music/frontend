import { describe, expect, it } from 'vitest'

import { isScreenPath } from './screen-path'

// Where a sign-in may return the fan to: an address of one of the screens.
describe('isScreenPath', () => {
	it.each([
		'/',
		'/settings',
		'/timetable?date=2026-12-01',
		'/concerts/c-1/checkout?sale=s-1',
		'/concerts/c-1/lottery-entries/new',
		'/legal/terms',
	])('takes %s', (path) => {
		expect(isScreenPath(path)).toBe(true)
	})

	it.each([
		'https://example.com',
		'//example.com',
		'/\\example.com',
		'/nowhere',
		'/concerts//checkout',
		'/auth/callback',
		'/auth/passkeys-callback',
		undefined,
		42,
	])('refuses %s', (path) => {
		expect(isScreenPath(path)).toBe(false)
	})
})
