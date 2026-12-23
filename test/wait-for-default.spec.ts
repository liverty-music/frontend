import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

// test/setup.ts lifts `vi.waitFor`'s 1 s default to a failure deadline, because
// specs wait on real dynamic imports whose cold transform can take longer.
describe('vi.waitFor', () => {
	it('waits for a condition that takes longer than 1 s', async () => {
		let ready = false
		setTimeout(() => {
			ready = true
		}, 1500)
		await vi.waitFor(() => expect(ready).toBe(true))
	})

	it('keeps a timeout the call names', async () => {
		await expect(
			vi.waitFor(() => expect(false).toBe(true), { timeout: 50 }),
		).rejects.toThrow()
	})

	it('reports its own unmet condition before the test times out', () => {
		// The deadline sits below the unit projects' test timeout, so a wait that
		// never holds fails with the condition, not "Test timed out". Vitest
		// carries the timeout in its worker config; `bun test` gets it from
		// the `--timeout` flag of scripts/bun-test.sh.
		const vitestTimeout = (
			globalThis as {
				__vitest_worker__?: { config: { testTimeout: number } }
			}
		).__vitest_worker__?.config.testTimeout
		const bunTimeout = () =>
			Number(
				/--timeout=(\d+)/.exec(
					readFileSync(join(process.cwd(), 'scripts/bun-test.sh'), 'utf8'),
				)?.[1],
			)
		expect(vitestTimeout ?? bunTimeout()).toBeGreaterThan(20_000)
	})
})
