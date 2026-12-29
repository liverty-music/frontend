import { describe, expect, it, vi } from 'vitest'

import { createLongFrameReporter } from './long-frame-reporter'

describe('createLongFrameReporter', () => {
	it('reports frames of 100 ms or more with their top script', () => {
		const capture = vi.fn()
		const report = createLongFrameReporter(capture, () => '/discovery', 20)

		report([
			{ duration: 80 },
			{
				duration: 120.4,
				scripts: [
					{ duration: 90, sourceFunctionName: 'loop', sourceURL: 'app.js' },
				],
			},
		])

		expect(capture).toHaveBeenCalledOnce()
		expect(capture).toHaveBeenCalledWith({
			duration_ms: 120,
			top_function: 'loop',
			top_script: 'app.js',
			route: '/discovery',
		})
	})

	it('names the longest script of the frame, not the first to run', () => {
		const capture = vi.fn()
		const report = createLongFrameReporter(capture, () => '/discovery', 20)

		report([
			{
				duration: 250,
				scripts: [
					{ duration: 8, sourceFunctionName: 'loop', sourceURL: 'a.js' },
					{ duration: 214, sourceFunctionName: 'prepare', sourceURL: 'b.js' },
					{ duration: 12, sourceFunctionName: 'flush', sourceURL: 'c.js' },
				],
			},
		])

		expect(capture.mock.calls[0][0]).toMatchObject({
			top_function: 'prepare',
			top_script: 'b.js',
		})
	})

	it('stops after the per-page limit', () => {
		const capture = vi.fn()
		const report = createLongFrameReporter(capture, () => '/discovery', 3)

		report(Array.from({ length: 5 }, () => ({ duration: 150 })))
		report([{ duration: 150 }])

		expect(capture).toHaveBeenCalledTimes(3)
	})
})
