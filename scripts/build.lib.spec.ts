import { describe, expect, it } from 'vitest'
import { leakedSource, stripSourceMapReference } from './build.lib'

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

describe('stripSourceMapReference', () => {
	it('removes the comment and keeps the chunk ID line hog adds after it', () => {
		expect(
			stripSourceMapReference(
				'a();\n//# sourceMappingURL=a.js.map\n//# chunkId=1\n',
			),
		).toBe('a();\n//# chunkId=1\n')
	})

	it('leaves the same text inside a line of code alone', () => {
		const code =
			'var s="//# sourceMappingURL=x";\nb();\n//# sourceMappingURL=a.js.map'
		expect(stripSourceMapReference(code)).toBe(
			'var s="//# sourceMappingURL=x";\nb();\n',
		)
	})
})
