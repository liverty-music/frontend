import { describe, expect, it } from 'vitest'
import { leakedSource } from './build.lib'

describe('leakedSource', () => {
	const map = '/repo/dist/assets/index-abc.js.map'

	it('finds an admin source in a fan chunk', () => {
		expect(
			leakedSource('/repo', map, ['../../src/a.ts', '../../admin/x.ts']),
		).toBe('/repo/admin/x.ts')
	})

	it('finds an organizer source', () => {
		expect(leakedSource('/repo', map, ['../../organizer/y.ts'])).toBe(
			'/repo/organizer/y.ts',
		)
	})

	it('passes shared and fan sources and a package named like an app', () => {
		expect(
			leakedSource('/repo', map, [
				'../../src/a.ts',
				'../../shared/b.ts',
				'../../node_modules/admin/index.js',
			]),
		).toBeUndefined()
	})
})
