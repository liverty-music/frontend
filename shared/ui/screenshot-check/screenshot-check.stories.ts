import { defineAureliaStory, type Meta } from '@aurelia/storybook'
import { expect } from 'storybook/test'
import { expectScreenshot } from '../../../.storybook/screenshot'

/**
 * A test of the story helper `expectScreenshot` itself: a comparison that
 * fails must report why, once. It used to be retried until the story's time
 * limit, so a mismatch showed as "Test timed out in 60000ms" with no diff.
 */
const meta = {
	title: 'Testing/ScreenshotCheck',
} satisfies Meta

export default meta

export const FailsOnce = {
	// `storybook-ja` takes no screenshots, so there is nothing to fail there.
	tags: ['latin-metrics'],
	render: () =>
		defineAureliaStory({
			template: '<div style="inline-size: 40px; block-size: 40px"></div>',
		}),
	play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		if (import.meta.env.MODE !== 'test') return
		const box = canvasElement.querySelector('div') as HTMLElement
		// A new colour every frame, so no two screenshots are the same and the
		// comparison fails without needing a baseline.
		let hue = 0
		let running = true
		const paint = () => {
			hue = (hue + 67) % 360
			box.style.background = `hsl(${hue} 100% 50%)`
			if (running) requestAnimationFrame(paint)
		}
		paint()
		try {
			await expect(expectScreenshot(box, 'never-stable')).rejects.toThrow(
				'Could not capture a stable screenshot',
			)
		} finally {
			running = false
		}
	},
}
