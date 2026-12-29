import { fakeId } from '../support/fake-id'
import { mockFanRpc } from '../support/fan-auth'
import { expect, type Page, test } from '../support/test'

/**
 * The bubble field as the keyboard and assistive technology get it, in the
 * running app: a canvas, which only a browser turns into an accessibility tree
 * with focusable buttons.
 *
 * Playwright's `getByRole` does not look inside a canvas, so the buttons are
 * found as elements and their roles and names read from Chromium's own
 * accessibility tree.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const CAPABILITY = 'components/infrastructure/fan/web/route/discovery'

const LONG_NAME = 'Aperture Science Psychoacoustics Laboratory'
const NAMES = [
	'Vaundy',
	LONG_NAME,
	...Array.from({ length: 10 }, (_, i) => `TOP ${i}`),
]

const button = (page: Page, name: string) =>
	page.locator('artist-bubbles button').filter({
		hasText: new RegExp(`^${name}$`),
	})

/** The buttons of the bubble field, as a screen reader gets them. */
async function namesInAccessibilityTree(page: Page): Promise<string[]> {
	const session = await page.context().newCDPSession(page)
	const { nodes } = await session.send('Accessibility.getFullAXTree')
	await session.detach()
	const byId = new Map(nodes.map((node) => [node.nodeId, node]))
	const group = nodes.find(
		(node) =>
			node.role?.value === 'group' &&
			String(node.name?.value).startsWith('Artist discovery bubbles'),
	)
	const names: string[] = []
	const walk = (ids: readonly string[] = []) => {
		for (const id of ids) {
			const node = byId.get(id)
			if (!node) continue
			if (node.role?.value === 'button') names.push(String(node.name?.value))
			else walk(node.childIds)
		}
	}
	walk(group?.childIds)
	return names
}

async function openDiscovery(page: Page): Promise<void> {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('language', 'en')
		localStorage.setItem('guest.home', 'JP-13')
	})
	await mockFanRpc(page, {
		'ArtistService/ListTop': {
			artists: NAMES.map((name, i) => ({
				id: { value: fakeId(`top-${i}`) },
				name: { value: name },
				mbid: { value: '' },
			})),
		},
		'ArtistService/ListSimilar': { artists: [] },
	})
	await page.goto('/discovery')
	await expect(button(page, 'Vaundy')).toBeAttached({ timeout: 60_000 })
}

/** The accessible name of the focused bubble button, if one has the focus. */
const focusedBubble = (page: Page) =>
	page.evaluate(() => {
		const host = document.querySelector('artist-bubbles')
		return document.activeElement === host
			? (host?.shadowRoot?.activeElement?.textContent ?? null)
			: null
	})

const followed = (page: Page) =>
	page.evaluate(() =>
		(
			JSON.parse(localStorage.getItem('guest.followedArtists') ?? '[]') as {
				artist: { name: string }
			}[]
		).map((f) => f.artist.name),
	)

async function tabIntoField(page: Page): Promise<void> {
	await page.locator('discovery-search-bar input').focus()
	for (let i = 0; i < 5 && (await focusedBubble(page)) === null; i++) {
		await page.keyboard.press('Tab')
	}
}

test(`@spec ${CAPABILITY} "Moving through the bubbles"`, async ({ page }) => {
	await openDiscovery(page)

	await tabIntoField(page)

	await expect(button(page, 'Vaundy')).toBeFocused()

	await page.keyboard.press('ArrowRight')

	await expect(button(page, LONG_NAME)).toBeFocused()

	await page.keyboard.press('ArrowLeft')

	await expect(button(page, 'Vaundy')).toBeFocused()

	// One tab stop: the next Tab leaves the field.
	await page.keyboard.press('Tab')

	await expect.poll(() => focusedBubble(page)).toBeNull()
})

test(`@spec ${CAPABILITY} "A shortened name is read whole"`, async ({
	page,
}) => {
	await openDiscovery(page)

	// The bubble draws it shortened on small radii; its button never does.
	await expect.poll(() => namesInAccessibilityTree(page)).toEqual(NAMES)
})

test(`@spec ${CAPABILITY} "Following with the keyboard"`, async ({ page }) => {
	await openDiscovery(page)
	await tabIntoField(page)

	await page.keyboard.press('Enter')

	await expect(button(page, 'Vaundy')).toHaveCount(0)
	await expect(button(page, LONG_NAME)).toBeFocused()
	expect(await followed(page)).toEqual(['Vaundy'])

	await page.keyboard.press('Space')

	await expect(button(page, 'TOP 0')).toBeFocused()
	expect(await followed(page)).toEqual(['Vaundy', LONG_NAME])
})

test(`@spec ${CAPABILITY} "Following from a screen reader"`, async ({
	page,
}) => {
	await openDiscovery(page)

	// A screen reader presses the element itself: pointer events of its own,
	// which carry no place on the field, then a click.
	const vaundy = button(page, 'Vaundy')
	await vaundy.dispatchEvent('pointerdown')
	await vaundy.dispatchEvent('pointerup')
	await vaundy.dispatchEvent('click')

	await expect(button(page, 'Vaundy')).toHaveCount(0)
	expect(await followed(page)).toEqual(['Vaundy'])
})
