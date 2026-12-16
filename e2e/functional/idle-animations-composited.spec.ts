import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const HANDOFF = 'components/infrastructure/fan/web/global/browser-handoff'

/**
 * The properties a browser animates on the compositor, with no layout and no
 * repaint of the page: `transform` (and its individual `translate`, `rotate`
 * and `scale`) and `opacity`.
 */
const COMPOSITED = new Set([
	'transform',
	'translate',
	'rotate',
	'scale',
	'opacity',
	'offset',
	'composite',
	'easing',
	'computedOffset',
])

/** What each running animation that never ends animates, and where. */
async function endlessAnimations(page: Page) {
	return page.evaluate(() =>
		document
			.getAnimations()
			.filter(
				(a) =>
					a.playState === 'running' &&
					a.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
			)
			.map((a) => {
				const effect = a.effect as KeyframeEffect
				const target = effect.target as Element | null
				const name =
					(a as CSSAnimation).animationName ?? a.id ?? 'a script animation'
				return {
					name: `${name}${effect.pseudoElement ? ` ${effect.pseudoElement}` : ''}`,
					// A shape inside an <svg> is laid out again whenever it moves; the
					// <svg> box itself is not.
					inSvgShape:
						target instanceof SVGElement && !(target instanceof SVGSVGElement),
					properties: [
						...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k))),
					],
				}
			}),
	)
}

/** An endless animation that costs the page more than the compositor's work. */
async function heavy(page: Page): Promise<string[]> {
	return (await endlessAnimations(page))
		.filter((a) => a.inSvgShape || a.properties.some((p) => !COMPOSITED.has(p)))
		.map(
			(a) =>
				`${a.name} (${a.inSvgShape ? 'a shape inside an <svg>' : a.properties.filter((p) => !COMPOSITED.has(p)).join(', ')})`,
		)
}

test.describe('the browser handoff screen', () => {
	const X_ON_ANDROID =
		'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36 TwitterAndroid/12.50.0'
	test.use({
		userAgent: X_ON_ANDROID,
		viewport: { width: 360, height: 700 },
		hasTouch: true,
	})

	test(`@spec ${HANDOFF} "X on Android points to the menu at the bottom" moves its pointer on the compositor`, async ({
		page,
	}) => {
		await page.addInitScript(() => localStorage.setItem('language', 'ja'))
		await page.route('**/liverty_music.rpc.**', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: '{}',
			}),
		)
		await page.goto('/')
		await expect(page.getByTestId('browser-handoff-pointer')).toBeVisible({
			timeout: 60_000,
		})
		const moving = (await endlessAnimations(page)).map((a) => a.name)
		expect(moving).toContain('handoff-hit')
		// The spark runs along the trail by its stroke, which repaints that one
		// drawing and lays nothing out.
		const costly = (await heavy(page)).filter(
			(h) => !h.startsWith('handoff-spark'),
		)
		expect(costly).toEqual([])
	})
})
