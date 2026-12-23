import { describe, expect, it } from 'vitest'

import { shareAddress, type ShareCampaign } from './share-address'

const ORIGIN = 'https://liverty-music.app'

describe('shareAddress', () => {
	it('@spec stories/recommend-liverty-music-to-a-friend "Each share names what was shared"', () => {
		const shares: [ShareCampaign, string][] = [
			['app', '/welcome'],
			['timetable', '/welcome'],
			['tier', '/welcome'],
			['concert', '/concerts/0190a000-0000-7000-8000-000000000001'],
		]
		for (const [campaign, path] of shares) {
			const url = new URL(shareAddress(ORIGIN, path, campaign))

			expect(url.origin + url.pathname).toBe(ORIGIN + path)
			// Exactly these: no `ref` and no id of the fan who shared.
			expect(Object.fromEntries(url.searchParams)).toEqual({
				utm_source: 'share',
				utm_medium: 'fan',
				utm_campaign: campaign,
			})
		}
	})

	it('drops any query of the path it was given', () => {
		expect(shareAddress(ORIGIN, '/welcome?ref=member-a', 'app')).toBe(
			`${ORIGIN}/welcome?utm_source=share&utm_medium=fan&utm_campaign=app`,
		)
	})
})
