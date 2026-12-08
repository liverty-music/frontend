import { describe, expect, it } from 'vitest'
import { appIsolation } from './vite-plugin-app-isolation'

const SPEC = 'components/infrastructure/fan/web/global/service-worker'

/** Runs the check over one written chunk, as Rollup would. */
function check(fileName: string, moduleIds: string[]): void {
	const hook = appIsolation('/repo').generateBundle as unknown as (
		this: { error(message: string): never },
		options: unknown,
		bundle: unknown,
	) => void
	hook.call(
		{
			error: (message) => {
				throw new Error(message)
			},
		},
		{},
		{ [fileName]: { type: 'chunk', fileName, moduleIds } },
	)
}

describe('appIsolation', () => {
	it(`@spec ${SPEC} "A build would put console code in the cache"`, () => {
		expect(() =>
			check('assets/approval-queue-route-a.js', [
				'/repo/admin/approval-queue/approval-queue-route.ts',
			]),
		).toThrow('assets/approval-queue-route-a.js holds /repo/admin/')
	})

	it('accepts console code the precache leaves out', () => {
		expect(() =>
			check('assets/admin/approval-queue-route-a.js', [
				'/repo/admin/approval-queue/approval-queue-route.ts',
			]),
		).not.toThrow()
	})
})
