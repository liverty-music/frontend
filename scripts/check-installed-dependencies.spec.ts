import { describe, expect, it } from 'vitest'

import { staleDependencies } from './check-installed-dependencies.lib'

const installed = (versions: Record<string, string>) => (name: string) =>
	versions[name] ?? null

describe('staleDependencies', () => {
	it('reports a pin that node_modules holds at another version', () => {
		const stale = staleDependencies(
			{ devDependencies: { vitest: '5.1.2', playwright: '1.66.0' } },
			installed({ vitest: '4.1.12', playwright: '1.66.0' }),
		)
		expect(stale).toEqual([
			{ name: 'vitest', pinned: '5.1.2', installed: '4.1.12' },
		])
	})

	it('reports a pin that is not installed', () => {
		expect(
			staleDependencies({ dependencies: { aurelia: '2.0.0' } }, installed({})),
		).toEqual([{ name: 'aurelia', pinned: '2.0.0', installed: null }])
	})

	it('skips a range, which any installed version may satisfy', () => {
		expect(
			staleDependencies(
				{ devDependencies: { typescript: '^6.0.0', sharp: '~0.34.0' } },
				installed({ typescript: '6.2.1', sharp: '0.34.9' }),
			),
		).toEqual([])
	})

	it('passes when every pin is installed as pinned', () => {
		expect(
			staleDependencies(
				{
					dependencies: { aurelia: '2.0.0' },
					devDependencies: { vitest: '5.1.2' },
				},
				installed({ aurelia: '2.0.0', vitest: '5.1.2' }),
			),
		).toEqual([])
	})
})
