import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderImage } from './stage-canvas'

describe('renderImage', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		Reflect.deleteProperty(document, 'fonts')
	})

	it("draws with the device's own face when a web font cannot be loaded", async () => {
		Object.defineProperty(document, 'fonts', {
			configurable: true,
			value: {
				load: vi.fn(async () => {
					throw new DOMException('offline', 'NetworkError')
				}),
			},
		})
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
			{} as unknown as null,
		)
		const png = new Blob(['png'])
		vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
			done(png),
		)
		const draw = vi.fn()

		await expect(renderImage('テスト', draw)).resolves.toBe(png)
		expect(draw).toHaveBeenCalledOnce()
	})
})
