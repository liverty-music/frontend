import { describe, expect, it } from 'vitest'

import { filterAnalyticsEvent } from './error-report-filter'

const ORIGIN = 'https://liverty-music.app'
const ISSUER = 'https://auth.liverty-music.app'

describe('filterAnalyticsEvent', () => {
	// The whole report of a referral link is checked in analytics-service.spec.ts.
	it('keeps no query of an address that an error message quotes', () => {
		const event = {
			event: '$exception',
			properties: {
				$current_url: `${ORIGIN}/concerts/x?ref=member-a`,
				$exception_list: [
					{
						type: 'Error',
						// `state` is also a key that `redactSecrets` rewrites.
						value: `Failed to load ${ORIGIN}/concerts/x?state=1&ref=member-a (no route for concerts/x?ref=member-a)`,
					},
					{
						type: 'Error',
						value: 'got 500 from https://api.example/v1?page=2',
					},
				],
			},
		}

		const filtered = filterAnalyticsEvent(event, ORIGIN, ISSUER)

		expect(JSON.stringify(filtered)).not.toContain('member-a')
		expect(filtered?.properties?.$current_url).toBe(`${ORIGIN}/concerts/x`)
		expect(filtered?.properties?.$exception_list).toEqual([
			{
				type: 'Error',
				value: `Failed to load ${ORIGIN}/concerts/x (no route for concerts/x)`,
			},
			// Another site's address is sent as it is.
			{ type: 'Error', value: 'got 500 from https://api.example/v1?page=2' },
		])
	})
})
