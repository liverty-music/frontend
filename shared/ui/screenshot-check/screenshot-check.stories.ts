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
		const { server } = await import('vitest/browser')
		// The baseline is committed for chromium-linux only, and `--update`
		// would replace it with this box; neither run can see the mismatch.
		if (server.platform !== 'linux') return
		if (server.config.snapshotOptions.updateSnapshot === 'all') return
		const box = canvasElement.querySelector('div') as HTMLElement
		// A still box against a 1×1 px baseline: the sizes differ on every run,
		// so the comparison fails the same way however fast the runner is.
		await expect(expectScreenshot(box, 'never-matches')).rejects.toThrow(
			'Screenshot does not match the stored reference',
		)
	},
}
