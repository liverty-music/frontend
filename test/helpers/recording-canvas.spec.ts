import { describe, expect, it } from 'vitest'

import { recordingCanvas } from './recording-canvas'

describe('recordingCanvas', () => {
	it('restores what a drawing set after save, as a real canvas does', () => {
		const { ctx, written } = recordingCanvas()

		ctx.save()
		ctx.shadowBlur = 40
		ctx.restore()
		ctx.fillText('plain', 0, 0)

		expect(written[0].glow).toBe(0)
	})
})
