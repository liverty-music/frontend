import { expect, it } from 'vitest'

// `bun test` stops a test after 5 s unless scripts/bun-test.sh raises it
// (`--timeout`; a `timeout` key in bunfig.toml is ignored). Specs that
// build or import cold chunks take longer on a loaded machine, as Vitest's
// 30 s limit allows.
it('lets a test run longer than the 5 s default of bun test', async () => {
	const start = Date.now()
	await new Promise((resolve) => setTimeout(resolve, 5_500))
	expect(Date.now() - start).toBeGreaterThanOrEqual(5_000)
})
