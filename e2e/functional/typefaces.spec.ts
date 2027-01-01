import type { Locator, Page } from '@playwright/test'

import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { mockFanRpc, mockIdentityProvider } from '../support/fan-auth'
import { seedSignedInFan } from '../support/fan-shell'
import { openTicket, reveal, seedQuestGuest } from '../support/quest'
import { type PlatformFont, renderedFonts } from '../support/rendered-fonts'
import { stubStripe } from '../support/stripe'
import { expect, test } from '../support/test'
import { clickCard, dateKey, localDate } from '../support/timetable'
import { wireDateTimeAt } from '../support/zoned-wire'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * The fan app's typefaces, as the browser actually draws them. Runs on the
 * Pixel 7 and iPhone 14 profiles (`typefaces-pixel7`, `typefaces-iphone`), both
 * on Chromium: which font drew a glyph is only reported by Chromium's DevTools
 * protocol (`CSS.getPlatformFontsForNode`).
 */

const CAPABILITY = 'components/infrastructure/fan/web/global/design-tokens'

const BODY = '公演の詳細と会場へのアクセスを確認できます'
const HEADLINE = 'Liverty 公演の詳細 2026'

/** 851マカポップ, as its font files name themselves. */
const BRAND = '851MkPOP'
const BRAND_FILES = /\/makapop-[^/]*\.woff2/

const SHEET_TITLE = 'concert-sheet .sheet-event-title'
const SHEET_ARTIST = 'concert-sheet .sheet-artist-name'

const concert = (artist: string, title: string) => ({
	artist: { id: fakeId(`typefaces-${artist}`), name: artist, mbid: '' },
	title,
})
const HITSUJIBUNGAKU = concert('羊文学', 'Hall Tour 2027')
const VAUNDY = concert('Vaundy', 'Arena Tour 2027')
const ONE_OK_ROCK = concert('ONE OK ROCK', 'TOUR 2027 – 春 –')
const CONCERTS = [HITSUJIBUNGAKU, VAUNDY, ONE_OK_ROCK]

/** The Timetable of a guest who follows the three, a concert of each at home. */
async function openTimetable(page: Page): Promise<void> {
	await page.addInitScript(
		(artists) => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(artists.map((artist) => ({ artist, hype: 'home' }))),
			)
		},
		CONCERTS.map((c) => c.artist),
	)
	await mockFanRpc(page, {
		'ConcertService/ListByArtists': concertWire({
			groups: CONCERTS.map(({ artist, title }, i) => ({
				date: localDate(1 + i),
				home: [
					{
						id: { value: fakeId(`typefaces-concert-${i}`) },
						performers: [
							{ id: { value: artist.id }, name: { value: artist.name } },
						],
						series: {
							id: { value: fakeId(`typefaces-series-${i}`) },
							title: { value: title },
						},
						localDate: localDate(1 + i),
						venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
						sourceUrl: { value: 'https://example.com' },
					},
				],
				nearby: [],
				away: [],
			})),
		}),
	})
	// Not until `load`: a font asked for before it holds it back, and "Slow
	// connection" keeps the brand's fonts waiting until the screen is read.
	await page.goto('/timetable', { waitUntil: 'domcontentloaded' })
	await page.locator('[data-live-card]').first().waitFor({ timeout: 30_000 })
}

/** The card of a concert, by its date: each has its own. */
const cardOf = (c: (typeof CONCERTS)[number]): string =>
	`.date-group[data-date-key="${dateKey(1 + CONCERTS.indexOf(c))}"] [data-live-card]`

async function openConcertSheet(
	page: Page,
	c: (typeof CONCERTS)[number],
): Promise<Locator> {
	await openTimetable(page)
	await clickCard(
		page.locator('[data-live-card]').filter({ hasText: c.artist.name }),
	)
	const title = page.locator(SHEET_TITLE)
	await expect(title).toHaveText(c.title)
	return title
}

const EVENT = fakeId('typefaces-event')
const ORDER = fakeId('typefaces-order')
const SALE = fakeId('typefaces-sale')
const STOCK = fakeId('typefaces-stock')
const SEAT_TYPE = fakeId('typefaces-seat-type')
const DAY_MS = 24 * 60 * 60 * 1000

/** A signed-in fan with an order for the concert, whose sale is open. */
async function seedBuyer(page: Page): Promise<void> {
	await stubStripe(page)
	await seedSignedInFan(
		page,
		{ language: 'ja' },
		{
			'ConcertService/Get': concertWire({
				concert: {
					id: { value: EVENT },
					performers: [
						{
							id: { value: HITSUJIBUNGAKU.artist.id },
							name: { value: HITSUJIBUNGAKU.artist.name },
						},
					],
					series: {
						id: { value: fakeId('typefaces-event-series') },
						title: { value: HITSUJIBUNGAKU.title },
						publishState: 'PUBLISH_STATE_PUBLISHED',
					},
					localDate: localDate(30),
					venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
				},
			}),
			'OrderService/Get': {
				order: {
					id: { value: ORDER },
					status: 'ORDER_STATUS_PAID',
					amount: '8000',
					currency: 'JPY',
				},
			},
			'TicketService/List': {
				tickets: [
					{
						id: { value: fakeId('typefaces-ticket') },
						orderId: { value: ORDER },
						eventId: { value: EVENT },
						status: 'TICKET_STATUS_ISSUED',
					},
				],
			},
			'TicketSaleService/ListByEvent': {
				ticketSales: [
					{
						id: { value: SALE },
						name: { value: '一般発売' },
						method: 'TICKET_SALE_METHOD_FIRST_COME',
						saleStartTime: wireDateTimeAt(Date.now() - DAY_MS),
						saleEndTime: wireDateTimeAt(Date.now() + 9 * DAY_MS),
						eventIds: [{ value: EVENT }],
					},
				],
				ticketStocks: [
					{
						id: { value: STOCK },
						eventId: { value: EVENT },
						seatTypeId: { value: SEAT_TYPE },
						state: 'TICKET_STOCK_STATE_AVAILABLE',
					},
				],
				seatTypes: [
					{
						id: { value: SEAT_TYPE },
						name: { value: 'S席' },
						price: { value: '8000' },
					},
				],
				perAccountLimit: 4,
			},
		},
	)
	await mockIdentityProvider(page)
}

/** How many characters each typeface drew. */
function drawnBy(fonts: PlatformFont[]): Record<string, number> {
	return Object.fromEntries(fonts.map((f) => [f.familyName, f.glyphCount]))
}

/** Waits until the element's text is drawn so: a font file may be on its way. */
async function expectDrawnBy(
	page: Page,
	selector: string,
	expected: Record<string, number>,
): Promise<void> {
	await expect
		.poll(async () => drawnBy(await renderedFonts(page, selector)))
		.toEqual(expected)
}

/** Opens /welcome and adds a body paragraph and a headline-small heading. */
async function openWithSamples(page: Page) {
	await page.goto('/welcome')
	await page.evaluate(
		({ body, headline }) => {
			const p = document.createElement('p')
			p.id = 'sample-body'
			p.textContent = body
			const h = document.createElement('h2')
			h.id = 'sample-headline'
			h.className = 'md-typescale-headline-small'
			h.textContent = headline
			document.body.append(p, h)
		},
		{ body: BODY, headline: HEADLINE },
	)
	// Web fonts load when text needs them; wait for the one these samples use.
	await page.evaluate(async (text) => {
		await document.fonts.load('400 16px "Noto Sans JP"', text)
		await document.fonts.ready
	}, BODY + HEADLINE)
}

test(`@spec ${CAPABILITY} "Japanese text looks the same on every device"`, async ({
	page,
}) => {
	await openWithSamples(page)

	const fonts = await renderedFonts(page, '#sample-body')
	expect(fonts.map((f) => f.familyName)).toEqual(['Noto Sans JP'])
	expect(fonts[0].isCustomFont).toBe(true)
})

test(`@spec ${CAPABILITY} "Japanese in a headline"`, async ({ page }) => {
	await openWithSamples(page)

	const fonts = await renderedFonts(page, '#sample-headline')
	// The Latin letters and digits too: a headline is not in the logo typeface.
	expect(drawnBy(fonts)).toEqual({ 'Noto Sans JP': HEADLINE.length })
})

test(`@spec ${CAPABILITY} "Event title and artist on the concert sheet"`, async ({
	page,
}) => {
	await openConcertSheet(page, HITSUJIBUNGAKU)

	await expectDrawnBy(page, SHEET_TITLE, { [BRAND]: 'Hall Tour 2027'.length })
	await expectDrawnBy(page, SHEET_ARTIST, { [BRAND]: '羊文学'.length })
	await expect(page.locator(SHEET_TITLE)).toHaveCSS('font-size', '24px')
	await expect(page.locator(SHEET_ARTIST)).toHaveCSS('font-size', '22px')
})

// The heading of the confirm dialog is in confirm-dialog.stories.ts.
test(`@spec ${CAPABILITY} "Confirm dialog and event title of the same size": the concert page`, async ({
	page,
}) => {
	await seedBuyer(page)
	await page.goto(`/concerts/${EVENT}`)

	const title = page.getByTestId('event-title')
	await expect(title).toHaveText(HITSUJIBUNGAKU.title, { timeout: 30_000 })
	await expect(title).toHaveCSS('font-size', '24px')
	await expectDrawnBy(page, '[data-testid="event-title"]', {
		[BRAND]: HITSUJIBUNGAKU.title.length,
	})
})

test(`@spec ${CAPABILITY} "Texts in the brand typeface": the event title of an order`, async ({
	page,
}) => {
	await seedBuyer(page)
	await page.goto(`/orders/${ORDER}`)

	const title = page.getByTestId('order-event').getByRole('heading')
	await expect(title).toHaveText(HITSUJIBUNGAKU.title, { timeout: 30_000 })
	await expect(title).toHaveCSS('font-size', '22px')
	await expectDrawnBy(page, '[data-testid="order-event"] h2', {
		[BRAND]: HITSUJIBUNGAKU.title.length,
	})
})

test(`@spec ${CAPABILITY} "Event title in small text"`, async ({ page }) => {
	await seedBuyer(page)
	await page.goto(`/concerts/${EVENT}/checkout?stock=${STOCK}`)

	const title = page.locator('.checkout-event-title')
	await expect(title).toHaveText(HITSUJIBUNGAKU.title, { timeout: 30_000 })
	await expect(title).toHaveCSS('font-size', '16px')
	// Its own typeface, not the stand-in for one that is still on its way.
	await expect(title).toHaveCSS('font-family', /^"Local Noto Sans JP"/)
	await expectDrawnBy(page, '.checkout-event-title', {
		'Noto Sans JP': HITSUJIBUNGAKU.title.length,
	})
})

test(`@spec ${CAPABILITY} "Latin artist name"`, async ({ page }) => {
	await openConcertSheet(page, ONE_OK_ROCK)

	await expectDrawnBy(page, SHEET_ARTIST, { [BRAND]: 'ONE OK ROCK'.length })
})

test(`@spec ${CAPABILITY} "A character the typeface does not draw"`, async ({
	page,
}) => {
	await openConcertSheet(page, ONE_OK_ROCK)

	// The dashes, whose glyphs are empty in the original font.
	await expectDrawnBy(page, SHEET_TITLE, {
		[BRAND]: 'TOUR 2027  春 '.length,
		'Noto Sans JP': '––'.length,
	})
})

test(`@spec ${CAPABILITY} "Artist names on Timetable cards"`, async ({
	page,
}) => {
	await openTimetable(page)

	await expectDrawnBy(page, `${cardOf(VAUNDY)} .artist-name`, {
		Righteous: 'Vaundy'.length,
	})
	await expectDrawnBy(page, `${cardOf(HITSUJIBUNGAKU)} .artist-name`, {
		'Noto Sans JP': '羊文学'.length,
	})
})

test(`@spec ${CAPABILITY} "Lane names"`, async ({ page }) => {
	await openTimetable(page)

	for (const lane of ['HOME', 'NEAR', 'AWAY']) {
		await expectDrawnBy(
			page,
			`.stage-header > [data-stage="${lane.toLowerCase()}"]`,
			{ Righteous: lane.length },
		)
	}
})

test(`@spec ${CAPABILITY} "Quest ticket"`, async ({ page }) => {
	await page.setViewportSize({ width: 412, height: 915 })
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')
	const families = async (selector: string) =>
		Object.keys(drawnBy(await renderedFonts(page, selector)))

	await expect(small.locator('.s-hook')).toBeVisible()
	expect(
		await families('[data-quest="sign-up"][data-state="rest"] .s-hook'),
	).toEqual([BRAND])

	const dialog = await openTicket(page, 'sign-up')
	await expect(dialog).toBeVisible()
	expect(await families('#quest-dialog-hook')).toEqual([BRAND])
	for (const plain of ['.b-text p', '.b-text .go', '.b-text .later'])
		expect(await families(`.quest-dialog ${plain}`)).toEqual(['Noto Sans JP'])
})

test(`@spec ${CAPABILITY} "Slow connection"`, async ({ page }) => {
	// Every file of the brand typeface waits until the title has been read.
	const arrive = Promise.withResolvers<void>()
	await page.route(BRAND_FILES, async (route) => {
		await arrive.promise
		await route.continue()
	})
	await openConcertSheet(page, HITSUJIBUNGAKU)

	const title = page.locator(SHEET_TITLE)
	await expect(title).toHaveText('Hall Tour 2027')
	// Drawn at once, in the next typeface of the stack.
	const waiting = await renderedFonts(page, SHEET_TITLE)
	expect(Object.keys(drawnBy(waiting))).not.toContain(BRAND)
	expect(waiting.reduce((sum, font) => sum + font.glyphCount, 0)).toBe(
		'Hall Tour 2027'.length,
	)

	arrive.resolve()
	await expectDrawnBy(page, SHEET_TITLE, { [BRAND]: 'Hall Tour 2027'.length })
})

test(`@spec ${CAPABILITY} "First visit to Welcome"`, async ({ page }) => {
	const requested: string[] = []
	page.on('request', (request) => {
		// The dev server also serves each file's address, as a script.
		if (request.resourceType() !== 'font') return
		const url = request.url()
		if (url.includes('makapop-')) requested.push(url)
	})
	await page.goto('/welcome')

	await expect
		.poll(() => requested.filter((url) => url.includes('makapop-fixed')))
		.toHaveLength(1)
	// The opening fills the viewport and the visitor has not scrolled: the title
	// lies under it, on a screen that cannot be reached yet.
	await expect(page.locator('.welcome-opening-name')).toBeInViewport()
	await expect(
		page.locator('welcome-hero[inert] .welcome-title'),
	).toBeAttached()
	// It holds every character of the title: no other file is fetched for it.
	await expect
		.poll(async () =>
			Object.keys(drawnBy(await renderedFonts(page, '.welcome-title'))),
		)
		.toEqual([BRAND])
	expect(requested).toHaveLength(1)
})

test(`@spec ${CAPABILITY} "Offline"`, async ({ page }) => {
	// The font files cannot be fetched and none is cached.
	await page.route('https://fonts.gstatic.com/**', (route) => route.abort())
	await page.route('**/*.woff2', (route) => route.abort())
	await page.goto('/welcome')
	await page.evaluate((body) => {
		const p = document.createElement('p')
		p.id = 'sample-body'
		p.textContent = body
		document.body.append(p)
	}, BODY)
	await page.evaluate(() => document.fonts.ready)

	const fonts = await renderedFonts(page, '#sample-body')
	// Drawn in a font installed on the device, not a downloaded web font (a
	// device may itself have Noto Sans JP installed, which is then used).
	expect(fonts.length).toBeGreaterThan(0)
	expect(fonts.every((f) => !f.isCustomFont)).toBe(true)

	// The layout stays usable: the text has a size and nothing overflows the
	// width of the screen.
	const sample = await page.locator('#sample-body').boundingBox()
	expect(sample?.width ?? 0).toBeGreaterThan(0)
	const overflow = await page.evaluate(
		() =>
			document.scrollingElement !== null &&
			document.scrollingElement.scrollWidth >
				document.scrollingElement.clientWidth,
	)
	expect(overflow).toBe(false)
})
