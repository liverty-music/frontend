import { allowSoftwareWebgl } from '../../src/routes/welcome/opening/software-webgl.fixture'
import { enableAnalytics, recordPostHog } from '../support/posthog'
import { expect as baseExpect, type Page, test } from '../support/test'
import { welcomePreviewBody } from '../support/welcome-preview'

/**
 * Welcome's opening in the app, under the policy it is served with: the service
 * name is drawn as a film, and the way leads on to the headline and the demo.
 * What each film draws is checked in src/routes/welcome/opening/.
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
	launchOptions: {
		args: [
			'--use-gl=swiftshader',
			'--enable-unsafe-swiftshader',
			'--ignore-gpu-blocklist',
		],
	},
})

const opening = (page: Page) => page.locator('welcome-opening')
const headline = (page: Page) => page.getByRole('heading', { level: 1 })
/** The language choice, by its label: the radio itself is visually hidden. */
const language = (page: Page) => page.getByText('日本語', { exact: true })
const wayOn = (page: Page) => page.getByTestId('welcome-opening-on')
const sound = (page: Page) => page.getByTestId('welcome-opening-sound')

/** The film needs a graphics processor, which no test machine has. */
const playInSoftware = (page: Page) =>
	page.addInitScript(allowSoftwareWebgl as () => void)

/**
 * Holds the film 1 second after its first picture, while it goes on being
 * drawn. The film runs on the time that passes, and in software the page
 * answers a step of a test only seconds later, when the name is long complete.
 */
const holdFilmAfterOneSecond = (page: Page) =>
	page.addInitScript(() => {
		const now = performance.now.bind(performance)
		let heldAt = Number.POSITIVE_INFINITY
		performance.now = () => Math.min(now(), heldAt)
		const firstPicture = new MutationObserver(() => {
			if (!document.querySelector('welcome-opening[data-drawn]')) return
			heldAt = now() + 1000
			firstPicture.disconnect()
		})
		firstPicture.observe(document, {
			subtree: true,
			attributeFilter: ['data-drawn'],
		})
	})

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

for (const name of ['beam', 'signal']) {
	// @spec components/infrastructure/fan/web/route/welcome "First sight of Welcome"
	// @spec components/infrastructure/fan/web/route/welcome "The scroll control leads to Screen 1"
	// @spec components/infrastructure/fan/web/route/welcome "A film named by the address"
	test(`${name} is drawn and heard under the page’s Content-Security-Policy, and the way leads to the demo`, async ({
		page,
	}) => {
		await playInSoftware(page)
		await mockBackend(page)
		await enableAnalytics(page)
		const events = await recordPostHog(page)
		const errors: string[] = []
		page.on('pageerror', (error) => errors.push(error.message))
		const sent = (event: string) =>
			events.filter((e) => e.event === event).map((e) => e.properties.film)

		const response = await page.goto(`/welcome?film=${name}`)
		// Without the policy this test would pass for any renderer.
		expect(response?.headers()['content-security-policy']).toContain(
			"script-src 'self' 'wasm-unsafe-eval'",
		)

		// The opening fills the viewport; nothing of the screens below is seen.
		await expect(opening(page)).toBeInViewport({ ratio: 1 })
		await expect(headline(page)).toBeAttached()
		await expect(headline(page)).not.toBeInViewport()
		await expect(language(page)).not.toBeInViewport()
		await expect(page.getByTestId('welcome-see-preview')).not.toBeInViewport()

		// The text also stands without a film, so it must not pass for one.
		await expect(opening(page)).toHaveAttribute('data-drawn', 'true', {
			timeout: 60_000,
		})

		await expect(sound(page)).toHaveAccessibleName('サウンドはオフ')
		await sound(page).click()
		// It says so only once the browser has made the sound.
		await expect(sound(page)).toHaveAccessibleName('サウンドはオン')

		// The film starts over with its sound and is drawn to its end.
		await wayOn(page).click({ timeout: 90_000 })
		await expect(headline(page)).toBeInViewport({ ratio: 1 })

		// With Screen 1 in its place, nothing is drawn for the opening any more.
		const pictures = await countPictures(page)
		await expect.poll(async () => pictures()).toBe(0)

		await page.getByTestId('welcome-see-preview').click()
		await expect(page.getByTestId('welcome-demo')).toBeInViewport({
			ratio: 0.9,
		})

		await expect.poll(() => sent('welcome.hero.viewed')).toEqual([name])
		expect(sent('welcome.sound.played')).toEqual([name])
		expect(sent('welcome.opening.viewed')).toEqual([])
		expect(errors).toEqual([])
	})
}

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
	// On an event that does not name it, the SDK adds PostHog's own answer: the
	// two really compete.
	await headline(page).scrollIntoViewIfNeeded()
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
	await page.goto('/welcome')
	await expect(opening(page)).toHaveAttribute('data-drawn', 'true', {
		timeout: 60_000,
	})
	expect(
		await page.evaluate(() => localStorage.getItem('welcome.opening-film')),
	).toMatch(/^(beam|signal)$/)
	await sound(page).click()
	await expect(sound(page)).toHaveAccessibleName('サウンドはオン')
	await headline(page).scrollIntoViewIfNeeded()
	await expect(headline(page)).toBeInViewport({ ratio: 1 })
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
	const below = [
		headline(page),
		language(page),
		page.getByTestId('welcome-get-started'),
		page.getByTestId('welcome-login'),
	]
	for (const part of below) {
		await expect(part).toBeAttached()
		await expect(part).not.toBeInViewport()
	}
	// The background is set up once it has drawn its first picture, and rests then.
	await expect.poll(drawn).toBeGreaterThan(0)
	expect(await motes()).toBe(0)

	await wayOn(page).click()
	for (const part of below) await expect(part).toBeInViewport({ ratio: 1 })
	await expect.poll(motes).toBeGreaterThan(0)

	await page.mouse.move(195, 400)
	await page.mouse.wheel(0, -844)
	await expect(headline(page)).not.toBeInViewport()
	await expect.poll(motes).toBe(0)
})

test(`@spec ${SPEC} "Scrolling before the name is complete"`, async ({
	page,
}) => {
	await playInSoftware(page)
	await holdFilmAfterOneSecond(page)
	await mockBackend(page)
	await page.goto('/welcome')
	await expect(opening(page)).toBeInViewport({ ratio: 1 })
	// The wheel turns over the film's picture, not over the text before it.
	await expect(opening(page)).toHaveAttribute('data-drawn', 'true', {
		timeout: 60_000,
	})

	await page.mouse.move(195, 400)
	await page.mouse.wheel(0, 700)

	// The page glides the rest of the way while the film is still drawn.
	await expect(headline(page)).toBeInViewport({ ratio: 1 })
	await expect(opening(page)).not.toBeInViewport()
	// The way on, once shown, stays: the name was not complete at any moment.
	await expect(wayOn(page)).toHaveCount(0)
})

test(`@spec ${SPEC} "Reduced motion jumps"`, async ({ page }) => {
	await playInSoftware(page)
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await mockBackend(page)
	await page.goto('/welcome')
	await expect(opening(page)).toHaveAttribute('data-drawn', 'true', {
		timeout: 60_000,
	})
	// The finished name stands at once, and there is nothing to pause.
	await expect(wayOn(page)).toBeVisible()
	await expect(page.getByTestId('welcome-opening-pause')).toHaveCount(0)
	await expect(sound(page)).toHaveCount(0)

	const scrolls = await countScrolls(page)
	await wayOn(page).click()
	await expect(headline(page)).toBeInViewport({ ratio: 1 })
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
	await expect(page.getByTestId('welcome-opening-pause')).toHaveCount(0)
	await expect(sound(page)).toHaveCount(0)

	await wayOn(page).click()
	await expect(headline(page)).toBeInViewport({ ratio: 1 })
})
