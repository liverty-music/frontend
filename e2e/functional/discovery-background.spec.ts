import { StorageKeys } from '../../src/constants/storage-keys'
import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 } })

/**
 * Discovery's background: the water behind the rows of the Artists view (shafts
 * of light, rippling light, rising air bubbles). What moves in it is painted
 * with the positioned elements, so every row after it must be positioned; the
 * tests below check each row in view.
 */

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'

/** The loops of the light shafts, the rippling light and the air bubbles. */
const LOOPS = [
	...Array<string>(16).fill('water-air-rise'),
	'water-ripple-a',
	'water-ripple-a-back',
	'water-ripple-b',
	...Array<string>(4).fill('water-shaft-glint'),
	...Array<string>(4).fill('water-shaft-sway'),
]

const water = (page: Page) => page.locator('discovery-water')
const PARTS = ['water-ripple', 'water-shafts', 'water-air']

/** The water's CSS animations in one play state, by name. */
function loops(page: Page, state: 'running' | 'paused'): Promise<string[]> {
	return water(page).evaluate(
		(el, state) =>
			el
				.getAnimations({ subtree: true })
				.filter((animation) => animation.playState === state)
				.map((animation) => (animation as CSSAnimation).animationName)
				.sort(),
		state,
	)
}

/** Where every part of the water is now, and how bright. */
function picture(page: Page): Promise<string> {
	return water(page).evaluate((el) =>
		[...el.querySelectorAll('*')]
			.map((part) => {
				const { transform, opacity } = getComputedStyle(part)
				return `${transform} ${opacity}`
			})
			.join('|'),
	)
}

/** The boxes after the water that render, and those it is painted over. */
function paintOrder(
	page: Page,
): Promise<{ checked: string[]; covered: string[] }> {
	return water(page).evaluate((el) => {
		// Paint order: let the water be hit-tested for a moment, then ask what
		// lies at the centre of each visible box after it in the layout, topmost
		// first. Each must be painted above the water.
		;(el as HTMLElement).style.pointerEvents = 'auto'
		const checked: string[] = []
		const covered: string[] = []
		// The block's class: the first that is not a bracket of a CUBE group.
		const name = (n: Element) => {
			const block = [...n.classList].find((c) => /^[a-z]/i.test(c))
			return block ? `.${block}` : n.tagName.toLowerCase()
		}
		// The boxes that render: a `display: contents` host has none of its own,
		// so its children stand in for it.
		const rendered = (n: Element): Element[] =>
			getComputedStyle(n).display === 'contents'
				? [...n.children].flatMap(rendered)
				: [n]
		const after = [...(el.parentElement?.children ?? [])].filter(
			(n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING,
		)
		for (const box of after.flatMap(rendered)) {
			const r = box.getBoundingClientRect()
			// Skip what paints nothing: rows another view hides, and
			// visually-hidden live regions (a clipped 1 px box).
			if (
				r.width < 2 ||
				r.height < 2 ||
				!box.checkVisibility({
					visibilityProperty: true,
					opacityProperty: true,
				})
			)
				continue
			const stack = document.elementsFromPoint(
				r.left + r.width / 2,
				r.top + r.height / 2,
			)
			const content = stack.findIndex((n) => box.contains(n))
			const behind = stack.findIndex((n) => el.contains(n))
			checked.push(name(box))
			if (behind !== -1 && (content === -1 || behind < content)) {
				covered.push(name(box))
			}
		}
		;(el as HTMLElement).style.pointerEvents = ''
		return { checked, covered }
	})
}

/** The water is under every row in view, the `rows` named among them. */
async function expectUnderRows(page: Page, rows: string[]): Promise<void> {
	const seen = await paintOrder(page)
	expect(seen.checked).toEqual(expect.arrayContaining(rows))
	expect(seen.covered).toEqual([])
}

test(`@spec ${DISCOVERY} "The bubble field is shown" @spec ${DISCOVERY} "Background visual depth"`, async ({
	page,
}) => {
	const patterns: string[] = []
	page.on('response', (response) => {
		if (/\/water-cells-[ab][\w-]*\.webp/.test(response.url()) && response.ok())
			patterns.push(response.headers()['content-type'] ?? '')
	})
	await seedSignedInFan(page)
	await openShell(page, '/discovery')

	await expect(water(page)).toHaveAttribute('aria-hidden', 'true')
	for (const part of PARTS) await expect(page.locator(part)).toBeVisible()
	// The two patterns of the rippling light arrive as images.
	await expect.poll(() => patterns).toEqual(['image/webp', 'image/webp'])

	// It covers the layout, behind the search bar and the bubbles.
	const layout = await page.locator('.discovery-layout').boundingBox()
	expect(await water(page).boundingBox()).toEqual(layout)
	await expectUnderRows(page, ['.search-bar', '.bubble-area'])

	// Every loop runs, and the picture changes.
	await expect.poll(() => loops(page, 'running')).toEqual(LOOPS)
	const first = await picture(page)
	await expect.poll(() => picture(page)).not.toBe(first)

	// Nothing of it takes a tap: a tap over the bubbles reaches their field.
	const taken = await water(page).evaluate((el) =>
		[el, ...el.querySelectorAll('*')].filter(
			(part) => getComputedStyle(part).pointerEvents !== 'none',
		),
	)
	expect(taken).toEqual([])
	const reached = await page.locator('.bubble-area').evaluate((area) => {
		const r = area.getBoundingClientRect()
		return [0.1, 0.5, 0.9].map((at) =>
			area.contains(
				document.elementFromPoint(r.left + r.width * at, r.top + r.height * at),
			),
		)
	})
	expect(reached).toEqual([true, true, true])
})

test(`@spec ${DISCOVERY} "Water with Animation off"`, async ({ page }) => {
	await seedSignedInFan(page)
	await page.addInitScript(
		(key) => localStorage.setItem(key, 'off'),
		StorageKeys.animation,
	)
	await openShell(page, '/discovery')

	for (const part of PARTS) await expect(page.locator(part)).toBeVisible()
	await expect.poll(() => loops(page, 'paused')).toEqual(LOOPS)
	expect(await loops(page, 'running')).toEqual([])
})

test(`@spec ${DISCOVERY} "Search and the Concerts view"`, async ({ page }) => {
	await seedSignedInFan(page)
	await openShell(page, '/discovery')
	await expect(water(page)).toBeVisible()

	await page.locator('.search-input').fill('a')
	await expect(page.locator('.search-results')).toBeVisible()
	await expect(water(page)).toBeHidden()
	await page.locator('.clear-button').click()
	await expect(water(page)).toBeVisible()

	const swap = page.getByTestId('discovery-swap')
	await swap.click()
	await expect(page.locator('discovery-concerts')).toBeAttached()
	await expect(water(page)).toBeHidden()
	await swap.click()
	await expect(water(page)).toBeVisible()
})

test(`@spec ${DISCOVERY} "The bubble field is shown" (onboarding)`, async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'false')
		localStorage.setItem('guest.home', 'JP-13')
	})
	await page.goto('/discovery')
	await expect(page.locator('onboarding-progress')).toBeVisible({
		timeout: 30_000,
	})
	await expectUnderRows(page, ['.search-bar', '.bubble-area'])
})
