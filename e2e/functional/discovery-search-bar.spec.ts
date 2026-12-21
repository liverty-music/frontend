import { fakeId } from '../support/fake-id'
import { expect, type Page, test } from '../support/test'

/**
 * Discovery's search bar in the running app on a 390 px phone, with the RPCs
 * mocked: the bubbles come from ListTop, focusing the bar opens nothing, the
 * trailing slot swaps Reset for Clear and back, and Reset reloads the bubbles
 * with the top artists. No ListTop request names a genre.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 844 } })

const CAPABILITY = 'components/infrastructure/fan/web/route/discovery'

const artistsOf = (prefix: string) => ({
	artists: Array.from({ length: 50 }, (_, i) => ({
		id: { value: fakeId(`${prefix}-${i}`) },
		name: { value: `${prefix.toUpperCase()} ${i}` },
		mbid: { value: '' },
	})),
})

const topArtists = artistsOf('top')
const similarArtists = artistsOf('similar')
const isTop = (id: string) => topArtists.artists.some((a) => a.id.value === id)
const isSimilar = (id: string) =>
	similarArtists.artists.some((a) => a.id.value === id)

/** Opens Discovery as a guest past onboarding; returns the ListTop requests. */
async function openDiscovery(page: Page): Promise<Record<string, unknown>[]> {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('language', 'ja')
		// The follow guide's wall takes the taps over the bubbles behind it, and
		// it appears while a test is about to tap one.
		localStorage.setItem('guide.seen:discovery.follow', '1')
	})
	const listTop: Record<string, unknown>[] = []
	await page.route('**/liverty_music.rpc.**', (route) => {
		const request = route.request()
		const json = (body: unknown) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(body),
			})
		if (request.url().includes('ListTop')) {
			listTop.push(request.postDataJSON() as Record<string, unknown>)
			return json(topArtists)
		}
		if (request.url().includes('ListSimilar')) return json(similarArtists)
		return json({})
	})
	await page.goto('/discovery')
	await page.locator('discovery-route').waitFor({ timeout: 60_000 })
	return listTop
}

/** The ids of the artists the physics field holds. */
function bubbleIds(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const el = document.querySelector('artist-bubbles') as HTMLElement & {
			$au: Record<string, { viewModel: unknown }>
		}
		const vm = el.$au['au:resource:custom-element'].viewModel as {
			physics: { getBubbles(): { artist: { id: string } }[] }
		}
		return vm.physics.getBubbles().map((b) => b.artist.id)
	})
}

/** A placeholder drawn while the field loads; a tap on one follows nothing. */
const isGhost = (id: string) => id.startsWith('__ghost__')

/** The number of artist bubbles, placeholders left out. */
const bubbleCount = async (page: Page) =>
	(await bubbleIds(page)).filter((id) => !isGhost(id)).length

/**
 * What the canvas draws against what the store published: the ids of the
 * live bodies (not fading out, no placeholder) and the ids of the field the
 * canvas is bound to, cut at its display limit.
 */
function canvasAgainstField(
	page: Page,
): Promise<{ drawn: string[]; field: string[] }> {
	return page.evaluate(() => {
		const el = document.querySelector('artist-bubbles') as HTMLElement & {
			$au: Record<string, { viewModel: unknown }>
		}
		const vm = el.$au['au:resource:custom-element'].viewModel as {
			artists: { id: string }[]
			layout: { displayCount: number }
			physics: {
				getBubbles(): { artist: { id: string }; isFadingOut?: boolean }[]
			}
		}
		const drawn = vm.physics
			.getBubbles()
			.filter((b) => !b.isFadingOut && !b.artist.id.startsWith('__ghost__'))
			.map((b) => b.artist.id)
		const field = vm.artists
			.slice(0, vm.layout.displayCount)
			.map((a) => a.id)
			.filter((id) => !id.startsWith('__ghost__'))
		return { drawn: drawn.sort(), field: field.sort() }
	})
}

/** The first artist bubble (no placeholder): its id and its centre in page coordinates. */
function firstBubble(
	page: Page,
): Promise<{ id: string; x: number; y: number }> {
	return page.evaluate(() => {
		const el = document.querySelector('artist-bubbles') as HTMLElement & {
			$au: Record<string, { viewModel: unknown }>
		}
		const vm = el.$au['au:resource:custom-element'].viewModel as {
			physics: {
				getBubbles(): {
					artist: { id: string }
					body: { position: { x: number; y: number } }
				}[]
			}
			canvas: HTMLCanvasElement
		}
		const canvas = vm.canvas.getBoundingClientRect()
		const b = vm.physics
			.getBubbles()
			.find((x) => !x.artist.id.startsWith('__ghost__'))
		if (!b) throw new Error('no artist bubble yet')
		return {
			id: b.artist.id,
			x: canvas.x + b.body.position.x,
			y: canvas.y + b.body.position.y,
		}
	})
}

/**
 * The first bubble once it holds still. The bubbles move for about a second
 * after they appear (measured: up to 15 px in 100 ms, the first 0.9 s), and a
 * tap at a position read while they move can land beside the bubble. In the
 * page, on each frame, the bubble's position is read; 12 frames in a row within
 * half a pixel of each other say the field has settled.
 */
function restingBubble(
	page: Page,
): Promise<{ id: string; x: number; y: number }> {
	return page.evaluate(
		() =>
			new Promise<{ id: string; x: number; y: number }>((resolve, reject) => {
				const el = document.querySelector('artist-bubbles') as HTMLElement & {
					$au: Record<string, { viewModel: unknown }>
				}
				const vm = el.$au['au:resource:custom-element'].viewModel as {
					physics: {
						getBubbles(): {
							artist: { id: string }
							body: { position: { x: number; y: number } }
						}[]
					}
					canvas: HTMLCanvasElement
				}
				const read = () => {
					const canvas = vm.canvas.getBoundingClientRect()
					const b = vm.physics
						.getBubbles()
						.find((x) => !x.artist.id.startsWith('__ghost__'))
					if (!b) return null
					return {
						id: b.artist.id,
						x: canvas.x + b.body.position.x,
						y: canvas.y + b.body.position.y,
					}
				}
				let last = read()
				let still = 0
				let frames = 0
				const step = () => {
					const now = read()
					const moved =
						!now ||
						!last ||
						now.id !== last.id ||
						Math.hypot(now.x - last.x, now.y - last.y) >= 0.5
					still = moved ? 0 : still + 1
					last = now
					if (now && still >= 12) return resolve(now)
					if (++frames > 1800)
						return reject(new Error('the bubbles never settled'))
					requestAnimationFrame(step)
				}
				requestAnimationFrame(step)
			}),
	)
}

test.describe('Discovery search bar', () => {
	test(`@spec ${CAPABILITY} "Focus opens nothing"`, async ({ page }) => {
		const listTop = await openDiscovery(page)

		// The bubbles come from ListTop, asked for 50 with no genre.
		await expect.poll(() => bubbleCount(page)).toBeGreaterThan(0)
		expect(listTop.length).toBeGreaterThan(0)
		for (const body of listTop) {
			expect(body).toMatchObject({ limit: 50 })
			expect(body).not.toHaveProperty('tag')
		}

		// At rest: Reset alone in the trailing slot.
		const bar = page.locator('.search-bar')
		await expect(bar.locator('button')).toHaveCount(1)
		await expect(page.locator('.reset-button')).toBeVisible()

		// Focus opens nothing: no further popover (the shell keeps its own
		// open), and the field keeps its place, size and artists.
		const popovers = await page.locator(':popover-open').count()
		const field = await page.locator('artist-bubbles').boundingBox()
		const artists = await bubbleIds(page)
		await page.locator('.search-input').focus()
		await expect(page.locator('.search-input')).toBeFocused()
		await expect(page.locator(':popover-open')).toHaveCount(popovers)
		expect(await page.locator('artist-bubbles').boundingBox()).toEqual(field)
		expect(await bubbleIds(page)).toEqual(artists)
	})

	test(`@spec ${CAPABILITY} "Typing swaps Reset for Clear"`, async ({
		page,
	}) => {
		await openDiscovery(page)
		const input = page.locator('.search-input')
		const layout = page.locator('.discovery-layout')

		// @spec components/infrastructure/fan/web/route/discovery "At rest"
		// Reset in the trailing slot, and the bubble area directly under the bar.
		await expect(page.locator('.reset-button')).toBeVisible()
		await expect(page.locator('.clear-button')).toHaveCount(0)
		await expect(layout).toHaveAttribute('data-search-mode', 'false')
		const bar = await page.locator('.search-bar').boundingBox()
		const bubbles = await page.locator('.bubble-area').boundingBox()
		expect(bubbles?.y).toBeCloseTo((bar?.y ?? 0) + (bar?.height ?? 0), 0)

		await input.click()
		await input.pressSequentially('Y')
		await expect(page.locator('.clear-button')).toBeVisible()
		await expect(page.locator('.reset-button')).toHaveCount(0)
		// Search mode begins with the first character.
		await expect(layout).toHaveAttribute('data-search-mode', 'true')

		// @spec components/infrastructure/fan/web/route/discovery "Clearing restores Reset"
		await page.locator('.clear-button').click()
		await expect(input).toHaveValue('')
		await expect(page.locator('.reset-button')).toBeVisible()
		await expect(page.locator('.clear-button')).toHaveCount(0)
	})

	test(`@spec ${CAPABILITY} "Reset restores global Top 50"`, async ({
		page,
	}) => {
		const listTop = await openDiscovery(page)
		await expect.poll(() => bubbleCount(page)).toBeGreaterThan(0)

		// A tap follows a bubble's artist and brings in similar artists, so
		// the field is no longer the top artists alone.
		const tapped = await restingBubble(page)
		await page.mouse.click(tapped.x, tapped.y)
		await expect
			.poll(async () => (await bubbleIds(page)).some(isSimilar), {
				timeout: 15_000,
			})
			.toBe(true)

		await page.locator('.reset-button').click()

		// The field is the top artists again, without the one just followed
		// (the ListTop answer may come from the app's cache of it), and no
		// failure is shown.
		await expect
			.poll(async () => {
				const ids = await bubbleIds(page)
				return ids.length > 0 && ids.every(isTop) && !ids.includes(tapped.id)
			})
			.toBe(true)
		await expect(page.locator('.reset-button')).toBeEnabled()
		await expect(page.getByText('リセットに失敗')).toHaveCount(0)

		// @spec components/infrastructure/fan/web/route/discovery "Reset re-synchronizes physics state"
		// Once the fades end, the canvas draws exactly the field the store
		// published: the pool count and the body count are equal.
		await expect
			.poll(async () => {
				const { drawn, field } = await canvasAgainstField(page)
				return field.length > 0 && drawn.join() === field.join()
			})
			.toBe(true)
		for (const body of listTop) expect(body).not.toHaveProperty('tag')
	})
})
