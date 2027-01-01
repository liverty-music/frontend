import { StorageKeys } from '../../src/constants/storage-keys'
import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 } })

/**
 * Discovery's background: the water behind the rows of the Artists view (shafts
 * of light, rippling light, rising air bubbles), drawn in one canvas by a
 * worker. It is painted with the positioned elements, so every row after it
 * must be positioned; the tests below check each row in view.
 */

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'

const water = (page: Page) => page.locator('discovery-water')
const canvas = (page: Page) => page.locator('discovery-water canvas')

/** The water as it is on screen now, read back from its canvas. */
function read(source: HTMLCanvasElement): string {
	const copy = document.createElement('canvas')
	copy.width = source.clientWidth
	copy.height = source.clientHeight
	copy.getContext('2d')?.drawImage(source, 0, 0, copy.width, copy.height)
	return copy.toDataURL()
}

const picture = (page: Page) => canvas(page).evaluate(read)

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
	await seedSignedInFan(page)
	await openShell(page, '/discovery')

	await expect(water(page)).toHaveAttribute('aria-hidden', 'true')
	// Drawn by its worker, the cell patterns of the rippling light included.
	await expect(canvas(page)).toHaveAttribute('data-drawn', 'true')

	// It covers the layout, behind the search bar and the bubbles.
	const layout = await page.locator('.discovery-layout').boundingBox()
	expect(await water(page).boundingBox()).toEqual(layout)
	expect(await canvas(page).boundingBox()).toEqual(layout)
	await expectUnderRows(page, ['.search-bar', '.bubble-area'])

	// It moves.
	await expect(canvas(page)).toHaveAttribute('data-running', 'true')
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

	// Its worker ends with the screen.
	const workers = () =>
		page.workers().filter((w) => w.url().includes('water-worker')).length
	expect(workers()).toBe(1)
	await page.getByRole('link', { name: 'My Artists' }).click()
	await expect.poll(workers).toBe(0)
})

test(`@spec ${DISCOVERY} "Water with Animation off"`, async ({ page }) => {
	await seedSignedInFan(page)
	await page.addInitScript(
		(key) => localStorage.setItem(key, 'off'),
		StorageKeys.animation,
	)
	// The picture at the moment the canvas is marked as drawn.
	await page.addInitScript(`
		const read = ${read}
		new MutationObserver(([{ target }]) => {
			window.pictureWhenDrawn ??= read(target)
		}).observe(document, { subtree: true, attributeFilter: ['data-drawn'] })
	`)
	await openShell(page, '/discovery')

	await expect(canvas(page)).toHaveAttribute('data-drawn', 'true')
	await expect(canvas(page)).toHaveAttribute('data-running', 'false')
	// Longer than many of its frames: the picture stays as it was.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
	const first = await page.evaluate(
		() => (window as unknown as { pictureWhenDrawn: string }).pictureWhenDrawn,
	)
	expect((await picture(page)) === first, 'the picture stayed').toBe(true)
})

test(`@spec ${DISCOVERY} "Search and the Concerts view"`, async ({ page }) => {
	await seedSignedInFan(page)
	await openShell(page, '/discovery')
	await expect(water(page)).toBeVisible()
	const running = () =>
		expect(canvas(page)).toHaveAttribute('data-running', 'true')
	const stopped = () =>
		expect(canvas(page)).toHaveAttribute('data-running', 'false')
	await running()

	await page.locator('.search-input').fill('a')
	await expect(page.locator('.search-results')).toBeVisible()
	await expect(water(page)).toBeHidden()
	await stopped()
	await page.locator('.clear-button').click()
	await expect(water(page)).toBeVisible()
	await running()

	const swap = page.getByTestId('discovery-swap')
	await swap.click()
	await expect(page.locator('discovery-concerts')).toBeAttached()
	await expect(water(page)).toBeHidden()
	await stopped()
	await swap.click()
	await expect(water(page)).toBeVisible()
	await running()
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
