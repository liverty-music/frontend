import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IHistory } from '../../../src/adapter/browser/history'
import { ConcertSheet } from '../../../src/components/concert-sheet/concert-sheet'
import { SvgIcon } from '../../../src/components/svg-icon/svg-icon'
import { GuideTargetCustomAttribute } from '../../../src/custom-attributes/guide-target'
import type { Concert, JourneyStatus } from '../../../src/entities/concert'
import { IAnalyticsService } from '../../../src/lib/analytics/analytics-service'
import ja from '../../../src/locales/ja/translation.json'
import { IAuthService } from '../../../src/services/auth-service'
import { IErrorReporter } from '../../../src/services/error-reporter'
import { IFollowStore } from '../../../src/services/follow-store'
import {
	INotificationPromptService,
	type PushState,
} from '../../../src/services/notification-prompt-service'
import { ITicketJourneyStore } from '../../../src/services/ticket-journey-store'
import { IUserStore } from '../../../src/services/user-store'
import { DateValueConverter } from '../../../src/value-converters/date'
import { createMockAuth } from '../../helpers/mock-auth'
import { createMockErrorReporter } from '../../helpers/mock-error-reporter'
import { createMockHistory } from '../../helpers/mock-history'

/**
 * Renders the real detail-sheet template. The bottom sheet is a pass-through
 * stub (jsdom has no Popover API or IntersectionObserver); its own dismiss
 * behaviour is covered by the bottom-sheet specs.
 */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'dismissable', 'ariaLabel'],
	},
	class {},
)

function event(overrides: Partial<Concert> = {}): Concert {
	return {
		id: 'ev-1',
		artistName: 'The Band',
		artistId: 'a1',
		performers: [{ id: '', name: 'The Band' }],
		venueName: 'Zepp Haneda',
		locationLabel: '東京都',
		date: new Date(2026, 10, 20),
		startTime: '19:00',
		openTime: '18:00',
		title: 'ONE MAN LIVE',
		sourceUrl: 'https://example.com/live',
		isFirstParty: false,
		hypeLevel: 'home',
		matched: true,
		artistHue: 0,
		...overrides,
	}
}

const analytics = { capture: vi.fn() }

interface RenderOptions {
	signedIn?: boolean
	status?: JourneyStatus
	/** Journeys of other events the fan has. */
	otherJourneys?: number
	push?: PushState
	/** The fan's hype level for the artist; absent means not followed. */
	hype?: 'watch' | 'home' | 'nearby' | 'away'
	/** Use the Japanese catalog instead of showing keys. */
	japanese?: boolean
	setHype?: (artistId: string, hype: string) => Promise<void>
	/** Saving or removing a ticket status is refused, as by a lost connection. */
	journeyWriteFails?: boolean
}

/** Stores behind the sheet, read back by the tests. */
interface Harness {
	journey: Map<string, JourneyStatus>
	setStatus: ReturnType<typeof vi.fn>
	remove: ReturnType<typeof vi.fn>
	signUp: ReturnType<typeof vi.fn>
	accept: ReturnType<typeof vi.fn>
	setHype: ReturnType<typeof vi.fn>
	hypeByArtist: Map<string, string>
}

let harness: Harness

async function render(ev: Concert, opts: RenderOptions = {}) {
	analytics.capture.mockClear()
	const journey = new Map<string, JourneyStatus>()
	if (opts.status) journey.set(ev.id, opts.status)
	for (let i = 0; i < (opts.otherJourneys ?? 0); i++) {
		journey.set(`other-${i}`, 'tracking')
	}
	const hypeByArtist = new Map<string, string>()
	if (opts.hype) hypeByArtist.set(ev.artistId, opts.hype)
	const auth = createMockAuth({ isAuthenticated: opts.signedIn ?? false })
	harness = {
		journey,
		setStatus: vi.fn(async (id: string, status: JourneyStatus) => {
			if (opts.journeyWriteFails) throw new Error('unavailable')
			journey.set(id, status)
		}),
		remove: vi.fn(async (id: string) => {
			if (opts.journeyWriteFails) throw new Error('unavailable')
			journey.delete(id)
		}),
		signUp: vi.fn(async () => {}),
		accept: vi.fn(async () => 'granted'),
		setHype: vi.fn(
			opts.setHype ??
				(async (artistId: string, hype: string) => {
					hypeByArtist.set(artistId, hype)
				}),
		),
		hypeByArtist,
	}
	;(auth as { signUp: unknown }).signUp = harness.signUp
	const fixture = await createFixture(
		'<concert-sheet event.bind="ev" component.ref="sheet"></concert-sheet>',
		class Host {
			public ev = ev
			public sheet!: ConcertSheet
		},
		[
			I18nConfiguration.customize((o) => {
				o.initOptions = opts.japanese
					? { lng: 'ja', resources: { ja: { translation: ja } } }
					: { lng: 'en', resources: { en: { translation: {} } } }
			}),
			ConcertSheet,
			BottomSheetStub,
			SvgIcon,
			DateValueConverter,
			GuideTargetCustomAttribute,
			Registration.instance(IAuthService, auth),
			Registration.instance(IErrorReporter, createMockErrorReporter()),
			Registration.instance(IHistory, createMockHistory()),
			Registration.instance(IFollowStore, {
				followedIds: new Set(opts.hype ? [ev.artistId] : []),
				hypeByArtist,
				follow: vi.fn(),
				setHype: harness.setHype,
				rereadHype: vi.fn(async () => undefined),
			}),
			Registration.instance(ITicketJourneyStore, {
				journeyMap: journey,
				known: true,
				// Read through `this`, as the real store does, so the sheet
				// observes the map.
				statusFor(
					this: { journeyMap: Map<string, JourneyStatus> },
					id?: string,
				) {
					return id ? this.journeyMap.get(id) : undefined
				},
				setStatus: harness.setStatus,
				delete: harness.remove,
			}),
			Registration.instance(INotificationPromptService, {
				pushState: vi.fn(async () => opts.push ?? 'on'),
				accept: harness.accept,
			}),
			Registration.instance(IUserStore, { currentHome: 'JP-13' }),
			Registration.instance(IRouter, { load: vi.fn() }),
			Registration.instance(IAnalyticsService, analytics),
		],
	).started
	await tasksSettled()
	// The sheet reads the push state asynchronously when it attaches.
	await new Promise((r) => setTimeout(r))
	await tasksSettled()
	return fixture
}

describe('ConcertSheet (fixture)', () => {
	it('shows the venue with its localized prefecture, and omits the line without one', async () => {
		// @spec components/infrastructure/fan/web/route/timetable "Display venue information"
		const withArea = await render(event())
		const text = withArea.appHost.textContent ?? ''
		expect(text).toContain('Zepp Haneda')
		expect(text).toContain('東京都')
		expect(text).not.toContain('JP-13')

		expect(
			withArea.appHost.querySelector('[data-testid="event-prefecture"]')
				?.textContent,
		).toBe('東京都')
		await withArea.stop(true)

		const without = await render(event({ locationLabel: '' }))
		expect(
			without.appHost.querySelector('[data-testid="event-prefecture"]'),
		).toBeNull()
		await without.stop(true)
	})

	it('shows no open time when it is not known', async () => {
		// @spec components/infrastructure/fan/web/route/timetable "An unknown open time"
		const fixture = await render(event({ openTime: undefined }))
		const times = fixture.appHost.querySelector('[data-testid="event-times"]')

		expect(times?.textContent).toContain('19:00')
		expect(times?.textContent).not.toContain('concert.open')
		expect(times?.textContent).not.toContain('—')
		await fixture.stop(true)
	})

	it('links to Google Maps with the venue and area, labelled by its i18n key', async () => {
		// @spec components/infrastructure/fan/web/route/timetable "Google Maps link"
		const fixture = await render(event())
		const link = fixture.appHost.querySelector(
			'a.text-link[href*="google.com/maps"]',
		) as HTMLAnchorElement
		expect(link.href).toBe(
			`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Zepp Haneda 東京都')}`,
		)
		expect(link.textContent).toBe('concertSheet.openInGoogleMaps')
		await fixture.stop(true)
	})

	it('opens the official info page in a new tab, labelled by its i18n key', async () => {
		// @spec components/infrastructure/fan/web/route/timetable "Ticket / official info link"
		const fixture = await render(event())
		const link = fixture.appHost.querySelector(
			'.sheet-tickets a.official-site',
		) as HTMLAnchorElement
		expect(link.href).toBe('https://example.com/live')
		expect(link.target).toBe('_blank')
		expect(link.textContent).toContain('concertSheet.viewOfficialInfo')
		await fixture.stop(true)
	})

	it('reports a tap on the source link and still follows it', async () => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Source link"
		const fixture = await render(event())
		const link = fixture.appHost.querySelector(
			'.sheet-tickets a.official-site',
		) as HTMLAnchorElement
		// jsdom would try to navigate; the listener runs before the default.
		link.addEventListener('click', (e) => {
			expect(e.defaultPrevented).toBe(false)
			e.preventDefault()
		})

		link.click()

		expect(analytics.capture).toHaveBeenCalledWith('concert.source.clicked', {
			event_id: event().id,
			artist_id: event().artistId,
		})
		await fixture.stop(true)
	})
})

/** The visible text of `selector`, trimmed. */
function textOf(root: Element, selector: string): string | undefined {
	return root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim()
}

async function press(root: Element, selector: string): Promise<void> {
	;(root.querySelector(selector) as HTMLButtonElement).click()
	await tasksSettled()
	await new Promise((r) => setTimeout(r))
	await tasksSettled()
}

const notify = '[data-testid="journey-notify-btn"]'

function signUpDialog(root: Element): HTMLDialogElement {
	const dialog = root.querySelector<HTMLDialogElement>(
		'dialog[data-testid="sign-up-dialog"]',
	)
	if (!dialog) throw new Error('no sign-up dialog')
	return dialog
}
const statusButton = (status: JourneyStatus) =>
	`.journey-row [data-journey-status="${status}"]`

describe('ConcertSheet ticket section (fixture)', () => {
	// @spec components/infrastructure/fan/web/global/concert-sheet "Order of the sheet"
	// @spec components/infrastructure/fan/web/route/timetable "Ticket / official info link"
	it('shows the event title, the artist, the date with the calendar link, the venue with its map link, then the ticket section ending with the official site button', async () => {
		const fixture = await render(event(), { signedIn: true, japanese: true })
		const root = fixture.appHost
		// The event title is the sheet's heading, the artist under it.
		expect(root.querySelector('h2')?.classList).toContain('sheet-event-title')
		expect(textOf(root, 'h2')).toBe(event().title)
		// The date's machine value is the concert's local calendar date.
		expect(
			root
				.querySelector('[data-testid="event-date"]')
				?.getAttribute('datetime'),
		).toBe('2026-11-20')
		const order = [
			'.sheet-event-title',
			'.sheet-artist-name',
			'[data-testid="add-to-calendar"]',
			'[data-testid="event-venue"]',
			'[data-testid="event-maps"]',
			'.sheet-tickets',
		].map((selector) => root.querySelector(selector))
		for (const [i, el] of order.entries()) {
			expect(el, `element ${i}`).not.toBeNull()
			if (i > 0) {
				expect(
					order[i - 1]?.compareDocumentPosition(el as Node) &
						Node.DOCUMENT_POSITION_FOLLOWING,
				).toBeTruthy()
			}
		}
		const tickets = root.querySelector('.sheet-tickets') as HTMLElement
		expect(tickets.lastElementChild?.matches('a.official-site')).toBe(true)
		expect(textOf(tickets, 'a.official-site')).toBe(
			'公式サイトでチケットを見る',
		)
		expect(
			root.querySelectorAll('a[href="https://example.com/live"]'),
		).toHaveLength(1)
		expect(root.querySelector('.sheet-actions')).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Back from the official site"
	it('keeps 申込済み in the row above the official site button', async () => {
		const fixture = await render(event(), { signedIn: true, status: 'applied' })
		const row = fixture.appHost.querySelector('.journey-row') as Element
		const official = fixture.appHost.querySelector('a.official-site') as Element
		expect(
			row.compareDocumentPosition(official) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		expect(
			row.querySelector(statusButton('applied'))?.getAttribute('aria-pressed'),
		).toBe('true')
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Start tracking"
	// @spec components/infrastructure/fan/web/route/timetable "Start tracking from detail view"
	it('starts tracking from the notification button', async () => {
		const fixture = await render(event(), { signedIn: true, japanese: true })
		const root = fixture.appHost
		expect(textOf(root, notify)).toBe('🔔 チケット販売の通知を受け取る')
		expect(root.querySelector(notify)?.getAttribute('data-emphasis')).toBe(
			'primary',
		)

		await press(root, notify)

		expect(harness.setStatus).toHaveBeenCalledWith('ev-1', 'tracking')
		expect(textOf(root, notify)).toBe('🔔 チケット販売の通知を受け取り中 ✓')
		expect(root.querySelector(notify)?.getAttribute('aria-pressed')).toBe(
			'true',
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Stop tracking"
	// @spec components/infrastructure/fan/web/route/timetable "Remove ticket journey from detail view"
	it('stops tracking when the selected notification button is pressed', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'tracking',
		})

		await press(fixture.appHost, notify)

		expect(harness.remove).toHaveBeenCalledWith('ev-1')
		expect(harness.journey.has('ev-1')).toBe(false)
		expect(fixture.appHost.querySelector('.journey-remove')).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Applied in one tap"
	it('sets Applied in one tap from Tracking', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'tracking',
			japanese: true,
		})
		const root = fixture.appHost

		await press(root, statusButton('applied'))

		expect(harness.setStatus).toHaveBeenCalledWith('ev-1', 'applied')
		expect(
			root.querySelector(statusButton('applied'))?.getAttribute('aria-pressed'),
		).toBe('true')
		expect(textOf(root, notify)).toBe('🔔 チケット販売の通知を受け取る')
		expect(root.querySelector(notify)?.getAttribute('data-emphasis')).toBe(
			'secondary',
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Clear a status"
	it('clears the status when the selected status is pressed', async () => {
		const fixture = await render(event(), { signedIn: true, status: 'applied' })

		await press(fixture.appHost, statusButton('applied'))

		expect(harness.remove).toHaveBeenCalledWith('ev-1')
		expect(harness.setStatus).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Saving fails"
	it.each([
		['setting', 'tracking', 'applied'],
		['clearing', 'applied', 'applied'],
	] as const)(
		'keeps the shown status and says so when %s a status fails',
		async (_, shown, pressed) => {
			const fixture = await render(event(), {
				signedIn: true,
				status: shown,
				journeyWriteFails: true,
			})
			const published: Snack[] = []
			fixture.container
				.get(IEventAggregator)
				.subscribe(Snack, (snack) => published.push(snack))
			fixture.component.sheet.isOpen = true

			await press(fixture.appHost, statusButton(pressed))

			expect(harness.journey.get('ev-1')).toBe(shown)
			const row = fixture.appHost.querySelector('.journey-row')
			const note = row?.nextElementSibling
			expect(note?.localName).toBe('failure-note')
			expect(note?.textContent).toContain('concertSheet.ticketStatusFailed')
			expect(note?.textContent).toContain('failure.service.reason')
			expect(published).toEqual([])
			await fixture.stop(true)
		},
	)

	// @spec components/infrastructure/fan/web/global/snack-bar "The screen shows the saved value again"
	it.each([
		['closed the sheet', (sheet: ConcertSheet) => sheet.close()],
		['left the screen', (sheet: ConcertSheet) => sheet.unbinding()],
	])(
		'says in a snack that a status failed once the fan has %s',
		async (_, leave) => {
			const fixture = await render(event(), {
				signedIn: true,
				status: 'tracking',
				journeyWriteFails: true,
			})
			const published: Snack[] = []
			fixture.container
				.get(IEventAggregator)
				.subscribe(Snack, (snack) => published.push(snack))
			leave(fixture.component.sheet)

			await press(fixture.appHost, statusButton('applied'))

			expect(harness.journey.get('ev-1')).toBe('tracking')
			expect(
				published.map((s) => [s.message, s.options?.detail, s.severity]),
			).toEqual([
				['concertSheet.ticketStatusFailed', 'failure.service.reason', 'error'],
			])
			await fixture.stop(true)
		},
	)

	// @spec components/infrastructure/fan/web/global/concert-sheet "After losing"
	it('offers the next sale after losing', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'lost',
			japanese: true,
		})
		const root = fixture.appHost
		expect(textOf(root, notify)).toBe('🔔 次のチケット販売の通知を受け取る')
		expect(root.querySelector(notify)?.getAttribute('data-emphasis')).toBe(
			'primary',
		)

		await press(root, notify)

		expect(harness.setStatus).toHaveBeenCalledWith('ev-1', 'tracking')
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Ticket secured"
	it('hides the notification button once tickets are paid', async () => {
		const fixture = await render(event(), { signedIn: true, status: 'paid' })
		const root = fixture.appHost
		expect(root.querySelector(notify)).toBeNull()
		expect(
			root.querySelector(statusButton('paid'))?.getAttribute('aria-pressed'),
		).toBe('true')
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Authenticated user sees the status controls"
	// @spec components/infrastructure/fan/web/route/timetable "Display ticket journey status"
	// @spec components/infrastructure/fan/web/route/timetable "One row for four statuses"
	// @spec components/infrastructure/fan/web/route/timetable "Canonical presentation kept"
	// @spec components/infrastructure/fan/web/route/timetable "Told without colour"
	it('shows the four other statuses in one row in journey order, 落選 after a separator', async () => {
		const fixture = await render(event(), { signedIn: true, japanese: true })
		const row = fixture.appHost.querySelector('.journey-row') as Element
		const items = [...row.children].map((el) =>
			el.classList.contains('journey-separator')
				? '|'
				: el.classList.contains('journey-arrow')
					? '›'
					: el.textContent?.replace(/\s+/g, ''),
		)
		expect(items).toEqual([
			'📝申込済み',
			'›',
			'💰当選・未入金',
			'›',
			'🎟️入金済み',
			'|',
			'💔落選',
		])
		expect(row.querySelector('[data-journey-status="tracking"]')).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Pressed state"
	it('exposes the pressed state of every status', async () => {
		const fixture = await render(event(), { signedIn: true, status: 'applied' })
		const pressed = [
			...fixture.appHost.querySelectorAll(
				'.sheet-tickets button[aria-pressed]',
			),
		].map((el) => [
			el.getAttribute('data-journey-status'),
			el.getAttribute('aria-pressed'),
		])
		expect(pressed).toEqual([
			['tracking', 'false'],
			['applied', 'true'],
			['unpaid', 'false'],
			['paid', 'false'],
			['lost', 'false'],
		])
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Keyboard"
	it('makes every status a native button, reached with Tab and activated with Enter or Space', async () => {
		const fixture = await render(event(), { signedIn: true, status: 'paid' })
		const buttons = [
			...fixture.appHost.querySelectorAll(
				'.sheet-tickets button[aria-pressed]',
			),
		]
		expect(buttons).toHaveLength(4)
		for (const button of buttons) {
			expect(button.tagName).toBe('BUTTON')
			expect(button.getAttribute('tabindex')).toBeNull()
			expect(button.getAttribute('role')).toBeNull()
		}
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Unauthenticated user sees no status row"
	// @spec components/infrastructure/fan/web/global/concert-sheet "No guest line in the ticket section"
	it('shows a guest the notification button, no status row and no line about an account', async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		const root = fixture.appHost
		expect(root.querySelector('.journey-row')).toBeNull()
		expect(textOf(root, notify)).toBe('🔔 チケット販売の通知を受け取る')
		expect(root.querySelector('[data-testid="push-line"]')).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Guest presses the button"
	it("opens the sign-up dialog over the sheet on a guest's press, starting nothing", async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		const root = fixture.appHost

		await press(root, notify)

		const dialog = signUpDialog(root)
		expect(dialog.hasAttribute('open')).toBe(true)
		expect(dialog.textContent).toContain(
			'おっと、まだアカウントを持っていないね？',
		)
		expect(dialog.textContent).toContain(
			'通知に必要なアカウントは無料ですぐに作成できるよ！',
		)
		expect(textOf(root, '[data-testid="sign-up-dialog-cancel"]')).toBe('あとで')
		expect(textOf(root, '[data-testid="sign-up-dialog-confirm"]')).toBe(
			'Sign Up',
		)
		expect(harness.signUp).not.toHaveBeenCalled()
		expect(harness.setStatus).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Guest chooses Sign Up"
	// @spec stories/sign-up-or-sign-in "Sign-up from the ticket sale notification button"
	it('starts sign-up that tracks the event on 「Sign Up」', async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		const root = fixture.appHost
		await press(root, notify)

		await press(root, '[data-testid="sign-up-dialog-confirm"]')
		await new Promise((r) => setTimeout(r))

		expect(harness.signUp).toHaveBeenCalledWith(
			expect.objectContaining({
				source: 'ticket_notify',
				returnTo: '/timetable?concert=ev-1',
				trackEventId: 'ev-1',
			}),
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Guest chooses later"
	it('closes the dialog on 「あとで」 and leaves the sheet as it was', async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		const root = fixture.appHost
		fixture.component.sheet.open(event(), 'timetable')
		await tasksSettled()
		await press(root, notify)

		await press(root, '[data-testid="sign-up-dialog-cancel"]')
		await new Promise((r) => setTimeout(r))

		expect(signUpDialog(root).hasAttribute('open')).toBe(false)
		expect(fixture.component.sheet.isOpen).toBe(true)
		expect(harness.signUp).not.toHaveBeenCalled()
		await fixture.stop(true)
	})
})

describe("ConcertSheet notification button's guide moment (fixture)", () => {
	const SPEC = 'components/infrastructure/fan/web/global/concert-sheet'
	const line = '[data-testid="sheet-notify-guide"]'

	beforeEach(() => localStorage.clear())

	async function openSheet(opts: RenderOptions) {
		const fixture = await render(event(), { japanese: true, ...opts })
		fixture.component.sheet.open(event(), 'timetable')
		await tasksSettled()
		return fixture
	}

	it(`@spec ${SPEC} "First concert a guest opens"`, async () => {
		const fixture = await openSheet({ signedIn: false })
		const root = fixture.appHost

		// The tutorial screen: a status that says the whole line, over the button.
		const screen = root.querySelector(`${line} output`)
		expect(screen?.querySelector('.visually-hidden')?.textContent).toBe(
			'気になるライブは見逃しNG！',
		)
		expect(root.querySelector(notify)?.hasAttribute('data-guide-active')).toBe(
			true,
		)

		// Pressing the button uses it: it ends and is not shown again.
		await press(root, notify)
		expect(root.querySelector(line)).toBeNull()
		expect(root.querySelector(notify)?.hasAttribute('data-guide-active')).toBe(
			false,
		)
		expect(localStorage.getItem('guide.seen:sheet.notify')).toBe('1')
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Concert already tracked"`, async () => {
		const fixture = await openSheet({ signedIn: true, status: 'tracking' })
		expect(fixture.appHost.querySelector(line)).toBeNull()
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Fan who tracks other concerts"`, async () => {
		const fixture = await openSheet({ signedIn: true, otherJourneys: 1 })
		expect(fixture.appHost.querySelector(line)).toBeNull()
		await fixture.stop(true)
	})

	it('ends when the sheet closes', async () => {
		const fixture = await openSheet({ signedIn: false })
		fixture.component.sheet.close()
		await tasksSettled()
		// It fades out before it goes.
		await vi.waitFor(() =>
			expect(fixture.appHost.querySelector(line)).toBeNull(),
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Card opens the real detail view"
	// @spec components/infrastructure/fan/web/global/concert-sheet "Concert sheet on Welcome"
	it("shows no notification button, push line or guide moment on Welcome's demo sheet", async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		fixture.component.sheet.demo = true
		fixture.component.sheet.open(event(), 'timetable')
		await tasksSettled()
		const root = fixture.appHost
		expect(root.querySelector(line)).toBeNull()
		expect(root.querySelector(notify)).toBeNull()
		expect(root.querySelector('[data-testid="push-line"]')).toBeNull()
		expect(root.querySelector('.journey-row')).toBeNull()
		// Official information, venue and calendar stay.
		expect(root.querySelector('a.official-site')).not.toBeNull()
		expect(root.querySelector('[data-testid="add-to-calendar"]')).not.toBeNull()
		expect(root.textContent).toContain('Zepp Haneda')
		await fixture.stop(true)
	})
})

describe('ConcertSheet push line (fixture)', () => {
	const line = '[data-testid="push-line"]'

	// @spec components/infrastructure/fan/web/global/concert-sheet "Tracking with push on"
	it('shows no line for Tracking when push is on: the button already says it', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'tracking',
			push: 'on',
			japanese: true,
		})
		expect(fixture.appHost.querySelector(notify)).not.toBeNull()
		expect(fixture.appHost.querySelector(line)).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "No status shows no line"
	it('shows the notification button and no line for no status', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			push: 'offerable',
			japanese: true,
		})
		expect(textOf(fixture.appHost, notify)).toBe(
			'🔔 チケット販売の通知を受け取る',
		)
		expect(fixture.appHost.querySelector(line)).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Tracking with push off"
	// @spec components/infrastructure/fan/web/global/notification-prompt "Offer in the ticket section"
	// @spec components/infrastructure/fan/web/global/notification-prompt "Fan allows from the concert sheet"
	it('offers push beside the line when push is off', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'tracking',
			push: 'offerable',
			japanese: true,
		})
		const root = fixture.appHost
		expect(textOf(root, `${line} span`)).toBe('通知がオフだよ')
		expect(textOf(root, `${line} button`)).toBe('オンにする')

		;(root.querySelector(`${line} button`) as HTMLButtonElement).click()

		// Within the press, so the browser prompt follows it.
		expect(harness.accept).toHaveBeenCalledWith({
			source: 'event_detail_sheet',
		})
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Applied"
	it('says the result day is pushed for Applied', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'applied',
			push: 'on',
			japanese: true,
		})
		expect(textOf(fixture.appHost, line)).toBe(
			'発表日がわかる抽選は、結果発表の日にプッシュ通知します🔔',
		)
		await fixture.stop(true)
	})

	it.each([
		[undefined, undefined],
		['unpaid', '期限までに入金を済ませましょう'],
		['paid', undefined],
		['lost', undefined],
	] as const)('shows the line of status %s', async (status, expected) => {
		const fixture = await render(event(), {
			signedIn: true,
			status,
			push: 'offerable',
			japanese: true,
		})
		expect(textOf(fixture.appHost, line)).toBe(expected)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "The line for each status and push permission"
	it.each([
		['none', undefined, 'on', undefined, false],
		['none', undefined, 'offerable', undefined, false],
		['Tracking', 'tracking', 'on', undefined, false],
		['Tracking', 'tracking', 'offerable', '通知がオフだよ', true],
		[
			'Applied',
			'applied',
			'on',
			'発表日がわかる抽選は、結果発表の日にプッシュ通知します🔔',
			false,
		],
		[
			'Applied',
			'applied',
			'offerable',
			'発表日がわかる抽選は、結果発表の日のプッシュ通知を受け取ろう🔔',
			true,
		],
		['Unpaid', 'unpaid', 'on', '期限までに入金を済ませましょう', false],
		['Unpaid', 'unpaid', 'offerable', '期限までに入金を済ませましょう', false],
	] as const)(
		'shows the line of %s (%s) with push %s',
		async (_name, status, push, text, offer) => {
			const fixture = await render(event(), {
				signedIn: true,
				status,
				push,
				japanese: true,
			})
			const root = fixture.appHost
			expect(textOf(root, `${line} span`)).toBe(text)
			expect(textOf(root, `${line} button`)).toBe(
				offer ? 'オンにする' : undefined,
			)
			expect(root.querySelector(line) === null).toBe(text === undefined)
			await fixture.stop(true)
		},
	)

	it('links to Settings where push cannot be turned on here', async () => {
		const fixture = await render(event(), {
			signedIn: true,
			status: 'applied',
			push: 'settings',
			japanese: true,
		})
		expect(textOf(fixture.appHost, `${line} button`)).toBe('設定')
		await fixture.stop(true)
	})
})

describe('ConcertSheet out-of-range notice (fixture)', () => {
	const notice = '[data-testid="out-of-range"]'

	// @spec components/infrastructure/fan/web/global/concert-sheet "Nearby fan opens a distant concert"
	it('says the current level pushes only nearby concerts and offers Away', async () => {
		const fixture = await render(event({ lane: 'away', matched: false }), {
			signedIn: true,
			hype: 'nearby',
			japanese: true,
		})
		const root = fixture.appHost
		expect(textOf(root, `${notice} .out-of-range-text`)).toBe(
			'今は東京周辺の新着ライブだけプッシュ通知対象です',
		)
		expect(textOf(root, `${notice} .reach-words`)).toBe('東京周辺')
		expect(textOf(root, `${notice} .out-of-range-action`)).toBe(
			'全ての新着ライブを受け取る',
		)
		// Under the venue, above the ticket section.
		expect(
			root
				.querySelector(notice)
				?.compareDocumentPosition(
					root.querySelector('.sheet-tickets') as Node,
				) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Widening"
	it('sets the lowest matching level as the fan own choice and says what it pushes', async () => {
		const fixture = await render(event({ lane: 'away', matched: false }), {
			signedIn: true,
			hype: 'nearby',
			push: 'on',
			japanese: true,
		})
		const root = fixture.appHost

		await press(root, `${notice} .out-of-range-action`)

		expect(harness.setHype).toHaveBeenCalledWith('a1', 'away')
		expect(textOf(root, `${notice} .out-of-range-text`)).toBe(
			'全ての新着ライブをプッシュ通知します🔔',
		)
		expect(root.querySelector(`${notice} .out-of-range-action`)).toBeNull()
		await fixture.stop(true)
	})

	it('offers push with the widened line when push is off', async () => {
		const fixture = await render(event({ lane: 'nearby', matched: false }), {
			signedIn: true,
			hype: 'home',
			push: 'offerable',
			japanese: true,
		})
		const root = fixture.appHost
		expect(textOf(root, `${notice} .out-of-range-action`)).toBe(
			'東京周辺の新着ライブも受け取る',
		)

		await press(root, `${notice} .out-of-range-action`)

		expect(harness.setHype).toHaveBeenCalledWith('a1', 'nearby')
		expect(textOf(root, `${notice} .out-of-range-text`)).toBe(
			'東京周辺の新着ライブをプッシュ通知で受け取ろう🔔',
		)
		expect(textOf(root, `${notice} .push-action`)).toBe('オンにする')
		await fixture.stop(true)
	})

	it('says Watch pushes nothing and offers the home lane', async () => {
		const fixture = await render(event({ lane: 'home', matched: false }), {
			signedIn: true,
			hype: 'watch',
			japanese: true,
		})
		expect(textOf(fixture.appHost, `${notice} .out-of-range-text`)).toBe(
			'今は新着ライブをプッシュ通知していません',
		)
		expect(textOf(fixture.appHost, `${notice} .out-of-range-action`)).toBe(
			'東京の新着ライブを受け取る',
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Notice and button by level and lane"
	it.each([
		['home', 'nearby', '東京', '東京周辺の新着ライブも受け取る'],
		['home', 'away', '東京', '全ての新着ライブを受け取る'],
		['nearby', 'away', '東京周辺', '全ての新着ライブを受け取る'],
		['watch', 'home', undefined, '東京の新着ライブを受け取る'],
		['watch', 'nearby', undefined, '東京周辺の新着ライブを受け取る'],
		['watch', 'away', undefined, '全ての新着ライブを受け取る'],
	] as const)(
		'at %s, for a concert in the %s lane',
		async (hype, lane, reach, button) => {
			const fixture = await render(event({ lane, matched: false }), {
				signedIn: true,
				hype,
				japanese: true,
			})
			const root = fixture.appHost
			expect(textOf(root, `${notice} .out-of-range-text`)).toBe(
				reach
					? `今は${reach}の新着ライブだけプッシュ通知対象です`
					: '今は新着ライブをプッシュ通知していません',
			)
			// The area named is the bold part of the notice.
			expect(textOf(root, `${notice} .reach-words`)).toBe(reach)
			expect(textOf(root, `${notice} .out-of-range-action`)).toBe(button)
			await fixture.stop(true)
		},
	)

	it('keeps the notice and says so when the save fails', async () => {
		const fixture = await render(event({ lane: 'away', matched: false }), {
			signedIn: true,
			hype: 'nearby',
			setHype: async () => {
				throw new Error('rpc')
			},
		})

		await press(fixture.appHost, `${notice} .out-of-range-action`)

		expect(
			fixture.appHost.querySelector(`${notice} .out-of-range-action`),
		).not.toBeNull()
		await fixture.stop(true)
	})

	it.each([
		['saved', '全ての新着ライブをプッシュ通知します🔔'],
		['refused', '今は東京周辺の新着ライブだけプッシュ通知対象です'],
	] as const)(
		'keeps the notice as it is until the new level is %s',
		async (end, after) => {
			const save = Promise.withResolvers<void>()
			// As the store does: the new level at once, the old one back when refused.
			const setHype = async (artistId: string, hype: string) => {
				harness.hypeByArtist.set(artistId, hype)
				await save.promise.catch((err) => {
					harness.hypeByArtist.set(artistId, 'nearby')
					throw err
				})
			}
			const fixture = await render(event({ lane: 'away', matched: false }), {
				signedIn: true,
				hype: 'nearby',
				push: 'on',
				japanese: true,
				setHype,
			})
			const text = () => textOf(fixture.appHost, `${notice} .out-of-range-text`)

			await press(fixture.appHost, `${notice} .out-of-range-action`)
			expect(harness.hypeByArtist.get('a1')).toBe('away')
			expect(text()).toBe('今は東京周辺の新着ライブだけプッシュ通知対象です')

			if (end === 'saved') save.resolve()
			else save.reject(new Error('unavailable'))
			await vi.waitFor(() =>
				expect(fixture.component.sheet.hypeUpdating).toBe(false),
			)
			await tasksSettled()
			expect(text()).toBe(after)
			await fixture.stop(true)
		},
	)

	it('says why beside the button when widening the level is refused for too many calls', async () => {
		const fixture = await render(event({ lane: 'away', matched: false }), {
			signedIn: true,
			hype: 'nearby',
			setHype: async () => {
				throw new ConnectError('refused', Code.ResourceExhausted)
			},
		})
		const published: Snack[] = []
		fixture.container
			.get(IEventAggregator)
			.subscribe(Snack, (snack) => published.push(snack))

		fixture.component.sheet.isOpen = true

		await press(fixture.appHost, `${notice} .out-of-range-action`)

		const note = fixture.appHost.querySelector('failure-note p')
		expect(note?.textContent).toContain('concertSheet.outOfRange.failed')
		expect(note?.textContent).toContain('failure.tooMany.title')
		expect(published).toEqual([])
		expect(harness.setHype).toHaveBeenCalledTimes(1)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Matched concert"
	it('shows no notice for a concert the level matches', async () => {
		const fixture = await render(event({ lane: 'away' }), {
			signedIn: true,
			hype: 'away',
		})
		expect(fixture.appHost.querySelector(notice)).toBeNull()
		await fixture.stop(true)
	})

	it('shows no notice in the Concerts view, whose lane is the browsed area', async () => {
		const fixture = await render(event({ lane: 'away', matched: false }), {
			signedIn: true,
			hype: 'nearby',
		})
		fixture.component.sheet.isConcertsView = true
		await tasksSettled()

		expect(fixture.appHost.querySelector(notice)).toBeNull()
		await fixture.component.sheet.widenHype()
		expect(harness.setHype).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	it("starts sign-up from a guest's 「Sign Up」", async () => {
		const fixture = await render(event(), { signedIn: false, japanese: true })
		const action = fixture.component.sheet.pushAction
		expect(action?.label).toBe('Sign Up')

		action?.callback()

		expect(harness.signUp).toHaveBeenCalledWith(
			expect.objectContaining({ source: 'ticket_notify' }),
		)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Artist not followed"
	it('shows no notice for an artist the fan does not follow', async () => {
		const fixture = await render(event({ lane: undefined, matched: false }), {
			signedIn: true,
		})
		expect(fixture.appHost.querySelector(notice)).toBeNull()
		await fixture.stop(true)
	})
})

describe('ConcertSheet official site button', () => {
	const SHEET = 'components/infrastructure/fan/web/global/concert-sheet'
	const button = (root: Element) =>
		root.querySelector<HTMLAnchorElement>('a.official-site')

	it(`@spec ${SHEET} "Source page that is no web page"`, async () => {
		const fixture = await render(
			event({ sourceUrl: 'javascript:alert(document.domain)' }),
			{ signedIn: true, japanese: true },
		)

		expect(button(fixture.appHost)).toBeNull()
		// The rest of the ticket section stays.
		const text = fixture.appHost.textContent ?? ''
		expect(text).toContain('申込済み')
		expect(text).toContain('チケット販売の通知を受け取る')
		await fixture.stop(true)
	})

	it(`@spec ${SHEET} "No source page"`, async () => {
		const fixture = await render(event({ sourceUrl: '' }))

		expect(button(fixture.appHost)).toBeNull()
		await fixture.stop(true)
	})

	it(`@spec ${SHEET} "Web page"`, async () => {
		const fixture = await render(
			event({ sourceUrl: 'https://artist.example/live' }),
		)

		expect(button(fixture.appHost)?.getAttribute('href')).toBe(
			'https://artist.example/live',
		)
		expect(button(fixture.appHost)?.target).toBe('_blank')
		await fixture.stop(true)
	})
})
