import { allowSoftwareWebgl } from '../../src/routes/welcome/opening/software-webgl.fixture'
import { enableAnalytics, recordPostHog } from '../support/posthog'
import {
	expect as baseExpect,
	type Locator,
	type Page,
	test,
} from '../support/test'
import { welcomePreviewBody } from '../support/welcome-preview'

/**
 * Welcome's opening in the app, under the policy it is served with: a picture
 * waits for the visitor's tap, the tap plays the film with its sound, and the way
 * leads on to the headline and the demo. What each film draws is checked in
 * src/routes/welcome/opening/, how the screens change into each other in
 * welcome-route.stories.ts.
 */

const SPEC = 'components/infrastructure/fan/web/route/welcome'

// Software WebGL is slow; the tests wait for the opening's own signals. While a
// film is drawn, the page can take 13 seconds to answer a single check.
test.describe.configure({ timeout: 120_000 })
const expect = baseExpect.configure({ timeout: 30_000 })
// In a file of its own because launch options start a new browser.
test.use({
	locale: 'ja-JP',
	viewport: { width: 390, height: 844 },
	serviceWorkers: 'block',
	// Chromium's own flags; WebKit does not start with them.
	launchOptions: [
		async ({ browserName }, use) => {
			await use(
				browserName === 'chromium'
					? {
							args: [
								'--use-gl=swiftshader',
								'--enable-unsafe-swiftshader',
								'--ignore-gpu-blocklist',
							],
						}
					: {},
			)
		},
		{ scope: 'worker' },
	],
})

const opening = (page: Page) => page.locator('welcome-opening')
const headline = (page: Page) => page.getByRole('heading', { level: 1 })
const wayOn = (page: Page) => page.getByTestId('welcome-opening-on')
const tap = (page: Page) => page.getByTestId('welcome-opening-tap')

const SCREENS = ['welcome-opening', 'welcome-hero', '.welcome-demo']

/**
 * The screen the visitor sees. The screens lie one over the other, so their
 * places say nothing; the page lets the visitor reach only the one in view.
 */
const expectScreen = (page: Page, screen: 'opening' | 'hero' | 'demo') =>
	expect
		.poll(() =>
			page.evaluate(
				(screens) =>
					screens.map((s) => {
						const el = document.querySelector<HTMLElement>(s)
						return el !== null && !el.inert
					}),
				SCREENS,
			),
		)
		.toEqual(['opening', 'hero', 'demo'].map((name) => name === screen))

/** How far the page has gone down, one second after the returned call. */
async function farthestScroll(page: Page): Promise<() => Promise<number>> {
	await page.locator('welcome-route').evaluate((el) => {
		const seen = window as unknown as { farthest: number }
		seen.farthest = el.scrollTop
		el.addEventListener('scroll', () => {
			seen.farthest = Math.max(seen.farthest, el.scrollTop)
		})
	})
	return () =>
		page.evaluate(async () => {
			await new Promise((resolve) => setTimeout(resolve, 1000))
			return (window as unknown as { farthest: number }).farthest
		})
}

/** The waiting picture, or the first picture of a film, is on the screen. */
const expectDrawn = (page: Page) =>
	// The text also stands without a film, so it must not pass for one.
	expect(opening(page)).toHaveAttribute('data-drawn', 'true', {
		timeout: 60_000,
	})

const expectState = (page: Page, state: string) =>
	expect(opening(page)).toHaveAttribute('data-state', state, {
		timeout: 90_000,
	})

/** Turns the wheel over the middle of the screen. */
async function wheel(page: Page, down: number): Promise<void> {
	const { width, height } = page.viewportSize()!
	await page.mouse.move(width / 2, height / 2)
	await page.mouse.wheel(0, down)
}

/** The film needs a graphics processor, which no test machine has. */
const playInSoftware = (page: Page) =>
	page.addInitScript(allowSoftwareWebgl as () => void)

/**
 * Holds the film 1 second after it begins, until the returned function is
 * called. The film runs on the time that passes, and in software the page
 * answers a step of a test only seconds later, when the name is long complete.
 */
async function holdFilmAfterOneSecond(
	page: Page,
): Promise<() => Promise<void>> {
	await page.addInitScript(() => {
		const now = performance.now.bind(performance)
		let heldAt = Number.POSITIVE_INFINITY
		performance.now = () => Math.min(now(), heldAt)
		const filmBegins = new MutationObserver(() => {
			if (!document.querySelector('welcome-opening[data-state="playing"]')) {
				return
			}
			heldAt = now() + 1000
			filmBegins.disconnect()
		})
		filmBegins.observe(document, {
			subtree: true,
			attributeFilter: ['data-state'],
		})
		Object.assign(window, {
			releaseFilm: () => {
				heldAt = Number.POSITIVE_INFINITY
			},
		})
	})
	return () =>
		page.evaluate(() =>
			(window as unknown as { releaseFilm(): void }).releaseFilm(),
		)
}

interface Sounds {
	/** How many sounds the page has started to play. */
	started(): Promise<number>
	/** Waits until the app has made the film's two sounds, which is slow here. */
	made(): Promise<void>
}

async function watchSounds(page: Page): Promise<Sounds> {
	await page.addInitScript(() => {
		const seen = window as unknown as {
			sounds: number
			renderings: number | null
		}
		seen.sounds = 0
		// Null until the app begins to make its first sound.
		seen.renderings = null
		const offline = OfflineAudioContext.prototype
		const startRendering = offline.startRendering
		offline.startRendering = async function () {
			seen.renderings = (seen.renderings ?? 0) + 1
			try {
				return await startRendering.apply(this)
			} finally {
				// Another step of the same sound may follow at once.
				setTimeout(() => seen.renderings!--, 300)
			}
		}
		const { prototype } = AudioBufferSourceNode
		const start = prototype.start
		prototype.start = function (...args) {
			// The app makes its sounds in an OfflineAudioContext, which nobody hears.
			if (this.context instanceof AudioContext) seen.sounds++
			start.apply(this, args)
		}
	})
	const read = (name: 'sounds' | 'renderings') =>
		page.evaluate(
			(key) => (window as unknown as Record<string, number | null>)[key],
			name,
		)
	return {
		started: () => read('sounds'),
		made: async () => {
			await expect.poll(() => read('renderings'), { timeout: 60_000 }).toBe(0)
		},
	}
}

async function mockBackend(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('language', 'ja'))
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	await page.route('**/*ListByArtists', (route) =>
		route.fulfill({
			contentType: 'application/json',
			body: welcomePreviewBody(),
		}),
	)
}

/** How many times the page scrolled: a jump is one step, a glide many. */
async function countScrolls(page: Page): Promise<() => Promise<number>> {
	await page.locator('welcome-route').evaluate((el) => {
		const seen = window as unknown as { scrolls: number }
		seen.scrolls = 0
		el.addEventListener('scroll', () => seen.scrolls++)
	})
	return () =>
		page.evaluate(() => (window as unknown as { scrolls: number }).scrolls)
}

/** Counts the pictures the films draw within the next second. */
async function countPictures(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const seen = window as unknown as { pictures: number }
		seen.pictures = 0
		const { prototype } = WebGL2RenderingContext
		const generateMipmap = prototype.generateMipmap
		prototype.generateMipmap = function (...args) {
			seen.pictures++
			generateMipmap.apply(this, args)
		}
	})
	return () =>
		page.evaluate(async () => {
			const seen = window as unknown as { pictures: number }
			seen.pictures = 0
			await new Promise((resolve) => setTimeout(resolve, 1000))
			return seen.pictures
		})
}

const WAYS = [
	{ film: 'beam', by: 'taps' },
	{ film: 'signal', by: 'keys' },
] as const

for (const { film, by } of WAYS) {
	// @spec components/infrastructure/fan/web/route/welcome "First sight of Welcome"
	// @spec components/infrastructure/fan/web/route/welcome "Film and sound start together"
	// @spec components/infrastructure/fan/web/route/welcome "Keyboard"
	// @spec components/infrastructure/fan/web/route/welcome "The scroll control leads to Screen 1"
	// @spec components/infrastructure/fan/web/route/welcome "The keyboard goes along"
	// @spec components/infrastructure/fan/web/route/welcome "A film named by the address"
	test(
		`${film} waits, plays with its sound under the page’s Content-Security-Policy and leads to the demo by ${by}`,
		{ tag: '@webkit' },
		async ({ page }) => {
			await playInSoftware(page)
			await mockBackend(page)
			await enableAnalytics(page)
			const events = await recordPostHog(page)
			const sounds = await watchSounds(page)
			const errors: string[] = []
			page.on('pageerror', (error) => errors.push(error.message))
			const sent = (event: string) =>
				events.filter((e) => e.event === event).map((e) => e.properties.film)
			/** Presses a control: with the mouse, or with the next Tab and Enter. */
			const press = async (control: Locator) => {
				if (by === 'taps') return control.click({ timeout: 90_000 })
				await control.waitFor({ timeout: 90_000 })
				await page.keyboard.press('Tab')
				await expect(control).toBeFocused()
				await page.keyboard.press('Enter')
			}

			const response = await page.goto(`/welcome?film=${film}`)
			// Without the policy this test would pass for any renderer.
			expect(response?.headers()['content-security-policy']).toContain(
				"script-src 'self' 'wasm-unsafe-eval'",
			)

			// The opening fills the viewport and waits; nothing below can be reached.
			await expect(opening(page)).toBeInViewport({ ratio: 1 })
			await expectDrawn(page)
			await expectState(page, 'waiting')
			await expect(headline(page)).toBeAttached()
			await expectScreen(page, 'opening')
			await sounds.made()
			expect(await sounds.started()).toBe(0)

			await press(tap(page))
			await expectState(page, 'complete')
			expect(await sounds.started()).toBe(1)

			await press(wayOn(page))
			await expectScreen(page, 'hero')
			await expect(headline(page)).toBeInViewport({ ratio: 1 })
			if (by === 'keys') {
				// The focus came along: the next Tab is on Screen 1.
				await page.keyboard.press('Tab')
				await expect(page.locator('welcome-hero :focus')).toBeAttached()
			}

			// With Screen 1 in its place, nothing is drawn for the opening any more.
			const pictures = await countPictures(page)
			await expect.poll(async () => pictures()).toBe(0)

			await page.getByTestId('welcome-see-preview').click()
			await expectScreen(page, 'demo')
			await expect(page.getByTestId('welcome-demo')).toBeInViewport({
				ratio: 0.9,
			})

			await expect.poll(() => sent('welcome.hero.viewed')).toEqual([film])
			expect(sent('welcome.sound.played')).toEqual([film])
			expect(sent('welcome.opening.viewed')).toEqual([])
			expect(errors).toEqual([])
		},
	)
}

// @spec components/infrastructure/fan/web/route/welcome "The name is complete"
test('the page holds still while the visitor’s film plays, and no longer', async ({
	page,
}) => {
	await playInSoftware(page)
	const release = await holdFilmAfterOneSecond(page)
	await mockBackend(page)
	await page.goto('/welcome?film=beam')
	await expectDrawn(page)
	await tap(page).click()
	await expectState(page, 'playing')

	const farthest = await farthestScroll(page)
	await wheel(page, 700)
	expect(await farthest()).toBe(0)
	await expectState(page, 'playing')

	await release()
	await expectState(page, 'complete')
	await wheel(page, 700)
	await expectScreen(page, 'hero')
})

// @spec components/infrastructure/fan/web/route/welcome "An assigned film"
test('the exposure event names the film the device is assigned to, whatever PostHog answers', async ({
	page,
}) => {
	await playInSoftware(page)
	await mockBackend(page)
	await page.addInitScript(() =>
		localStorage.setItem('welcome.opening-film', 'beam'),
	)
	await enableAnalytics(page)
	// PostHog evaluates the Experiment's flag by itself and may answer the other
	// variant for this visitor.
	const events = await recordPostHog(page, {
		flags: { 'welcome-opening-film': 'signal' },
	})
	const variants = (event: string) =>
		events
			.filter((e) => e.event === event)
			.map((e) => e.properties['$feature/welcome-opening-film'])

	await page.goto('/welcome')
	await expect
		.poll(() => variants('welcome.opening.viewed'), { timeout: 90_000 })
		.toEqual(['beam'])
	// It counts from the waiting picture on: nobody has tapped.
	await expectState(page, 'waiting')
	// On an event that does not name it, the SDK adds PostHog's own answer: the
	// two really compete.
	await wheel(page, 700)
	await expect.poll(() => variants('welcome.hero.viewed')).toEqual(['signal'])
	const [exposure] = events.filter((e) => e.event === 'welcome.opening.viewed')
	expect(exposure.properties.film).toBe('beam')
})

test(`@spec ${SPEC} "Analytics off"`, async ({ page }) => {
	await playInSoftware(page)
	await mockBackend(page)
	await page.addInitScript(() =>
		localStorage.setItem(
			'consent.state',
			JSON.stringify({ version: 2, analytics: false, sessionReplay: false }),
		),
	)
	await enableAnalytics(page)
	const events = await recordPostHog(page)
	const sounds = await watchSounds(page)
	await page.goto('/welcome')
	await expectDrawn(page)
	await sounds.made()
	expect(
		await page.evaluate(() => localStorage.getItem('welcome.opening-film')),
	).toMatch(/^(beam|signal)$/)
	await tap(page).click()
	await expectState(page, 'complete')
	expect(await sounds.started()).toBe(1)
	await wheel(page, 700)
	await expectScreen(page, 'hero')
	// Leaving the page makes the SDK send whatever it still holds.
	await page.goto('about:blank')
	expect(events.filter((e) => e.event.startsWith('welcome.'))).toEqual([])
})

// @spec components/infrastructure/fan/web/route/welcome "First sight of Welcome"
// @spec components/infrastructure/fan/web/route/welcome "Ambient background rests behind the opening"
test('only the opening is seen at first, and the ambient background moves below it', async ({
	page,
}) => {
	await mockBackend(page)
	// Without preview data Screen 1 holds [Get Started] and [Log In] itself.
	await page.route('**/*ListByArtists', (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	await page.addInitScript(() => {
		const seen = window as unknown as { motes: number }
		seen.motes = 0
		const { prototype } = CanvasRenderingContext2D
		const drawImage = prototype.drawImage as (...args: unknown[]) => void
		prototype.drawImage = function (
			this: CanvasRenderingContext2D,
			...args: unknown[]
		) {
			if (this.canvas.classList.contains('welcome-ambient')) seen.motes++
			drawImage.apply(this, args)
		} as typeof prototype.drawImage
	})
	/** The motes drawn so far. */
	const drawn = () =>
		page.evaluate(() => (window as unknown as { motes: number }).motes)
	/** The motes drawn within half a second: seeing that none is takes a while. */
	const motes = () =>
		page.evaluate(async () => {
			const seen = window as unknown as { motes: number }
			const before = seen.motes
			await new Promise((resolve) => setTimeout(resolve, 500))
			return seen.motes - before
		})
	await page.goto('/welcome')

	await expect(wayOn(page)).toBeVisible()
	expect(await opening(page).boundingBox()).toEqual({
		x: 0,
		y: 0,
		width: 390,
		height: 844,
	})
	await expectScreen(page, 'opening')
	const onScreen1 = [
		headline(page),
		page.getByText('日本語', { exact: true }),
		page.getByTestId('welcome-get-started'),
		page.getByTestId('welcome-login'),
	]
	for (const part of onScreen1) await expect(part).toBeAttached()
	// The Tab key goes round without a stop on Screen 1.
	for (let i = 0; i < 6; i++) {
		await page.keyboard.press('Tab')
		expect(
			await page.evaluate(
				() => document.activeElement?.closest('welcome-hero') ?? null,
			),
		).toBeNull()
	}
	// The background is set up once it has drawn its first picture, and rests then.
	await expect.poll(drawn).toBeGreaterThan(0)
	expect(await motes()).toBe(0)

	await wayOn(page).click()
	await expectScreen(page, 'hero')
	for (const part of onScreen1) await expect(part).toBeInViewport({ ratio: 1 })
	await expect.poll(motes).toBeGreaterThan(0)

	await wheel(page, -844)
	await expectScreen(page, 'opening')
	await expect.poll(motes).toBe(0)
})

test.describe('with a finger', () => {
	test.use({ hasTouch: true, isMobile: true })
	// Real touches need Chromium's DevTools protocol.
	test.skip(({ browserName }) => browserName !== 'chromium')

	/** Swipes over the middle of the screen; a negative distance goes up. */
	async function swipe(page: Page, distance: number): Promise<void> {
		const { width, height } = page.viewportSize()!
		const from = { x: width / 2, y: height / 2 - distance / 2 }
		const cdp = await page.context().newCDPSession(page)
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
			cdp.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: y === undefined ? [] : [{ x: from.x, y }],
			})
		await touch('touchStart', from.y)
		for (let step = 1; step <= 8; step++) {
			await touch('touchMove', from.y + (distance * step) / 8)
			// One frame per step, as a finger moves.
			await page.evaluate(() => new Promise(requestAnimationFrame))
		}
		await touch('touchEnd')
		await cdp.detach()
	}

	test(`@spec ${SPEC} "A swipe is no tap"`, async ({ page }) => {
		await playInSoftware(page)
		await mockBackend(page)
		await page.goto('/welcome?film=beam')
		await expectDrawn(page)

		await swipe(page, -600)
		await expectScreen(page, 'hero')
		await swipe(page, 600)
		await expectScreen(page, 'opening')
		await expectState(page, 'waiting')
	})

	test(`@spec ${SPEC} "A swipe during the film"`, async ({ page }) => {
		await playInSoftware(page)
		const release = await holdFilmAfterOneSecond(page)
		await mockBackend(page)
		await page.goto('/welcome?film=beam')
		await expectDrawn(page)
		await tap(page).tap()
		await expectState(page, 'playing')

		const farthest = await farthestScroll(page)
		await swipe(page, -600)
		expect(await farthest()).toBe(0)
		await expectState(page, 'playing')

		await release()
		await expectState(page, 'complete')
		await swipe(page, -600)
		await expectScreen(page, 'hero')
	})
})

// @spec components/infrastructure/fan/web/route/welcome "Scrolling before the name is complete"
test('the visitor can scroll on without a tap, and the waiting picture is still there', async ({
	page,
}) => {
	await playInSoftware(page)
	await mockBackend(page)
	await page.goto('/welcome?film=beam')
	await expectDrawn(page)

	await wheel(page, 700)
	await expectScreen(page, 'hero')
	await expect(headline(page)).toBeInViewport({ ratio: 1 })

	await wheel(page, -700)
	await expectScreen(page, 'opening')
	await expectState(page, 'waiting')
})

// @spec components/infrastructure/fan/web/route/welcome "Without preview data — CTAs fall back to Screen 1"
test('without concerts for the demo, Screen 1 is the last screen and has both buttons', async ({
	page,
}) => {
	await mockBackend(page)
	await page.route('**/*ListByArtists', (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	await page.goto('/welcome')
	await wayOn(page).click()
	await expectScreen(page, 'hero')
	const buttons = [
		page.getByTestId('welcome-get-started'),
		page.getByTestId('welcome-login'),
	]
	for (const button of buttons) {
		await expect(button).toBeInViewport({ ratio: 1 })
	}
	await expect(page.getByTestId('welcome-see-preview')).toHaveCount(0)
	await expect(page.locator('.welcome-demo')).toHaveCount(0)
	expect(await page.locator('.welcome-hero').boundingBox()).toMatchObject({
		y: 0,
		height: 844,
	})
})

test(`@spec ${SPEC} "A phone on its side"`, async ({ page }) => {
	await page.setViewportSize({ width: 740, height: 320 })
	await mockBackend(page)
	await page.route('**/*ListByArtists', (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	await page.goto('/welcome')
	await wayOn(page).click()
	await expectScreen(page, 'hero')
	for (const part of [
		headline(page),
		page.getByTestId('welcome-get-started'),
		page.getByTestId('welcome-login'),
	]) {
		await expect
			.poll(async () => {
				const seen = await part.evaluate((el) => {
					const { top, bottom } = el.getBoundingClientRect()
					return top >= 0 && bottom <= innerHeight
				})
				if (!seen) await wheel(page, 40)
				return seen
			})
			.toBe(true)
	}
	// It was Screen 1 that scrolled, and not the page.
	await expectScreen(page, 'hero')
})

test(`@spec ${SPEC} "Reduced motion jumps"`, async ({ page }) => {
	await playInSoftware(page)
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await mockBackend(page)
	await page.goto('/welcome')
	await expectDrawn(page)
	// The finished name stands at once, and no tap is asked for.
	await expect(wayOn(page)).toBeVisible()
	await expect(tap(page)).toHaveCount(0)

	const scrolls = await countScrolls(page)
	await wayOn(page).click()
	await expectScreen(page, 'hero')
	expect(await scrolls()).toBe(1)
})

test(`@spec ${SPEC} "The browser cannot draw the film"`, async ({ page }) => {
	// No WebGL2, as in a browser that offers no 3D drawing.
	await page.addInitScript(() => {
		const getContext = HTMLCanvasElement.prototype.getContext
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			...args: Parameters<typeof getContext>
		) {
			return args[0] === 'webgl2' ? null : getContext.apply(this, args)
		} as typeof getContext
	})
	await mockBackend(page)
	await page.goto('/welcome')

	await expect(wayOn(page)).toBeVisible()
	await expect(
		opening(page).getByText('Liverty Music', { exact: true }),
	).toBeInViewport({ ratio: 1 })
	await expect(opening(page)).not.toHaveAttribute('data-drawn')
	await expect(tap(page)).toHaveCount(0)

	await wayOn(page).click()
	await expectScreen(page, 'hero')
	await expect(headline(page)).toBeInViewport({ ratio: 1 })
})
