import { createFixture } from '@aurelia/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ImageArriveCustomAttribute } from '../../src/custom-attributes/image-arrive'

// jsdom loads no image: the events and `decode()` are driven by hand. Each
// decode waits until the test resolves it.
const decodes: Array<() => void> = []

function stubDecode(): void {
	Object.defineProperty(HTMLImageElement.prototype, 'decode', {
		configurable: true,
		value: () => new Promise<void>((resolve) => decodes.push(resolve)),
	})
}

const settle = () => new Promise((resolve) => setTimeout(resolve))

async function build() {
	stubDecode()
	const failed = vi.fn()
	const fixture = await createFixture
		.component(
			class App {
				src = 'https://example.com/a.jpg'
				failed = failed
			},
		)
		.html(
			'<img src.bind="src" alt="" image-arrive image-failed.trigger="failed()">',
		)
		.deps(ImageArriveCustomAttribute)
		.build().started
	const image = fixture.getBy('img') as HTMLImageElement
	return { fixture, image, failed }
}

afterEach(() => {
	decodes.length = 0
})

describe('image-arrive', () => {
	it('is loading until the image has been decoded', async () => {
		const { fixture, image } = await build()
		expect(image.dataset.state).toBe('loading')

		image.dispatchEvent(new Event('load'))
		await settle()
		expect(image.dataset.state).toBe('loading')

		decodes[0]()
		await settle()
		expect(image.dataset.state).toBe('loaded')
		await fixture.stop(true)
	})

	it('drops the decode of an image a newer one replaced', async () => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "A newer image wins"
		const { fixture, image } = await build()
		image.dispatchEvent(new Event('load'))
		await settle()

		fixture.component.src = 'https://example.com/b.jpg'
		await settle()
		decodes[0]()
		await settle()
		expect(image.dataset.state).toBe('loading')

		image.dispatchEvent(new Event('load'))
		await settle()
		decodes[1]()
		await settle()
		expect(image.dataset.state).toBe('loaded')
		await fixture.stop(true)
	})

	it('reports an image that cannot be loaded', async () => {
		const { fixture, image, failed } = await build()
		image.dispatchEvent(new Event('error'))

		expect(image.dataset.state).toBe('failed')
		expect(failed).toHaveBeenCalledOnce()
		await fixture.stop(true)
	})
})
