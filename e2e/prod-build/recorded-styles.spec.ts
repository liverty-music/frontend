import { mockFanRpc } from '../support/fan-auth'
import {
	enableAnalytics,
	recordingStarts,
	recordPostHog,
	snapshotsOf,
	stringsUnder,
} from '../support/posthog'
import { expect, test } from '../support/test'

/**
 * The app's stylesheet in a session recording. Only the production build links
 * it as a file, which the recorder writes into the recording in its own step;
 * the dev server injects `<style>` elements. PostHog and the backend are mocked.
 */

const SPEC = 'components/infrastructure/fan/web/global/analytics'

test.beforeEach(() => {
	test.skip(
		test.info().project.name !== 'prod-build-phone-light',
		'behaves the same at every size and theme',
	)
})

test(`@spec ${SPEC} "The recording shows the app's styles"`, async ({
	page,
}) => {
	await mockFanRpc(page)
	await enableAnalytics(page)
	const events = await recordPostHog(page, { recording: true })
	await page.goto('/welcome')
	await recordingStarts(page, events)

	const css = (snapshots: unknown) =>
		stringsUnder(snapshots, '_cssText').join('').replace(/\s+/g, '')
	// The recorder sends the page first and its styles later, in idle time.
	expect(css(snapshotsOf(events).filter((s) => s.type === 2)).length).toBe(0)
	const lastRule = await page.evaluate(() => {
		const sheet = [...document.styleSheets].find((s) =>
			s.href?.startsWith(location.origin),
		)
		return [...(sheet?.cssRules ?? [])].at(-1)?.cssText ?? ''
	})
	expect(lastRule).not.toBe('')
	await expect
		.poll(
			() => css(snapshotsOf(events)).includes(lastRule.replace(/\s+/g, '')),
			{
				timeout: 20_000,
			},
		)
		.toBe(true)
})
