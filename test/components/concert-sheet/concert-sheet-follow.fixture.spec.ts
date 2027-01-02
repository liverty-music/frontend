import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IHistory } from '../../../src/adapter/browser/history'
import { ConcertSheet } from '../../../src/components/concert-sheet/concert-sheet'
import { SvgIcon } from '../../../src/components/svg-icon/svg-icon'
import type { Artist } from '../../../src/entities/artist'
import type { Concert } from '../../../src/entities/concert'
import { IAnalyticsService } from '../../../src/lib/analytics/analytics-service'
import { IAuthService } from '../../../src/services/auth-service'
import { IErrorReporter } from '../../../src/services/error-reporter'
import {
	DailyFollowCapError,
	FollowLimitReached,
	FollowLimitReachedError,
} from '../../../src/services/follow-refusal'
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
 * The detail sheet's follow CTA, rendered from the real template. The bottom
 * sheet is a pass-through stub (jsdom has no Popover API); its own behaviour is
 * covered by the bottom-sheet specs.
 */
/** What push means for this browser in the test; 'on' unless a test says. */
const pushState: PushState = 'on'

const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'dismissable', 'ariaLabel'],
	},
	class {},
)

const ARTIST: Artist = { id: 'a1', name: 'The Band', mbid: '' }

function event(overrides: Partial<Concert> = {}): Concert {
	return {
		id: 'ev-1',
		artistName: 'The Band',
		artistId: 'a1',
		performers: [{ id: '', name: 'The Band' }],
		artist: ARTIST,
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

interface Options {
	readonly authenticated?: boolean
	readonly followed?: readonly string[]
	/** What FollowStore.follow throws, as the store does at a refusal. */
	readonly followError?: Error
}

/**
 * Renders the sheet and opens it on `ev` as the timetable does, in the All
 * Nearby or the My Timetable context. The follow store is the fan's follow
 * set; `follow` adds to it, as FollowService.Follow does through the store.
 */
async function render(ev: Concert, isConcertsView: boolean, o: Options = {}) {
	const followedIds = new Set<string>(o.followed ?? [])
	const followStore = {
		followedIds,
		follow: vi.fn(async (artist: Artist) => {
			if (o.followError) throw o.followError
			followedIds.add(artist.id)
		}),
	}
	const fixture = await createFixture(
		'<concert-sheet component.ref="sheet"></concert-sheet>',
		class Host {
			public sheet!: ConcertSheet
		},
		[
			// Key actions add a step for the error report.
			Registration.instance(IErrorReporter, createMockErrorReporter()),
			I18nConfiguration.customize((opts) => {
				opts.initOptions = {
					lng: 'en',
					resources: { en: { translation: {} } },
				}
			}),
			ConcertSheet,
			BottomSheetStub,
			SvgIcon,
			DateValueConverter,
			Registration.instance(
				IAuthService,
				createMockAuth({ isAuthenticated: o.authenticated ?? true }),
			),
			Registration.instance(IHistory, createMockHistory()),
			Registration.instance(IFollowStore, followStore),
			Registration.instance(ITicketJourneyStore, {
				journeyMap: new Map(),
				statusFor: () => undefined,
			}),
			Registration.instance(IAnalyticsService, { capture: vi.fn() }),
			Registration.instance(INotificationPromptService, {
				pushState: vi.fn(async () => pushState),
				accept: vi.fn(),
			}),
			Registration.instance(IUserStore, { currentHome: 'JP-13' }),
			Registration.instance(IRouter, { load: vi.fn() }),
		],
	).started
	// The Concerts view on Discovery opens the sheet with the follow action;
	// the timetable opens it without.
	fixture.component.sheet.open(
		ev,
		isConcertsView ? 'discovery_concerts' : 'timetable',
		isConcertsView,
	)
	await tasksSettled()
	const button = () =>
		fixture.appHost.querySelector<HTMLButtonElement>('.follow-action')
	const following = () =>
		fixture.appHost.querySelector(
			'[data-testid="discovery-concerts-following"]',
		)
	const header = () =>
		fixture.appHost.querySelector<HTMLElement>('.sheet-artist-row')
	const published: unknown[] = []
	const ea = fixture.container.get(IEventAggregator)
	ea.subscribe(FollowLimitReached, (m) => published.push(m))
	ea.subscribe(Snack, (m) => published.push(m))
	return { fixture, followStore, button, following, header, published }
}

describe('ConcertSheet follow CTA (fixture)', () => {
	// @spec components/infrastructure/fan/web/global/concert-sheet "An artist not followed"
	// @spec components/infrastructure/fan/web/global/concert-sheet "Order of the sheet"
	it('shows the follow button beside the artist name, under the event title and above the date and venue', async () => {
		const { fixture, button, header } = await render(event(), true)

		// The event title is the heading and comes before the artist's row.
		const title = fixture.appHost.querySelector('h2.sheet-event-title')
		expect(title).not.toBeNull()
		expect(
			title?.compareDocumentPosition(header() as Node) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()

		expect(button()?.textContent).toBe('discoveryConcerts.follow.action')
		// In the header row with the name, before the details.
		expect(header()?.contains(button())).toBe(true)
		expect(header()?.querySelector('.sheet-artist-name')).not.toBeNull()
		const details = fixture.appHost.querySelector('.sheet-details')
		expect(
			button()?.compareDocumentPosition(details as Node) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Opened from the Timetable"
	it('shows no follow CTA in My Timetable, even for an unfollowed artist', async () => {
		const { fixture, button, following } = await render(event(), false)

		expect(button()).toBeNull()
		expect(following()).toBeNull()
		expect(
			fixture.appHost.querySelector(
				'[data-testid="discovery-concerts-follow"]',
			),
		).toBeNull()
		// The rest of the sheet renders as before.
		expect(fixture.appHost.textContent).toContain('Zepp Haneda')
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Following from the sheet"
	it('follows the artist and turns the button into a Following indicator', async () => {
		const { fixture, followStore, button, following } = await render(
			event(),
			true,
		)

		button()?.click()
		await tasksSettled()

		expect(followStore.follow).toHaveBeenCalledOnce()
		expect(followStore.follow).toHaveBeenCalledWith(ARTIST)
		expect(button()).toBeNull()
		expect(following()?.textContent).toBe('discoveryConcerts.follow.following')
		// No DNA Orb in the sheet: the follow does not play the absorption.
		expect(fixture.appHost.querySelector('artist-bubbles')).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "An artist not yet resolved"
	it('shows no follow button, and throws nothing, when the artist is unresolved', async () => {
		const { fixture, followStore, button } = await render(
			event({ artist: undefined }),
			true,
		)

		expect(button()).toBeNull()
		// A stale invocation of the write path is guarded, not thrown.
		await expect(fixture.component.sheet.follow()).resolves.toBeUndefined()
		expect(followStore.follow).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "An artist already followed"
	it('shows no follow button for an artist the fan already follows', async () => {
		const { fixture, button } = await render(event(), true, {
			followed: ['a1'],
		})

		expect(button()).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "A guest"
	it('shows a guest no follow button in any context', async () => {
		for (const concertsView of [true, false]) {
			const { fixture, followStore, button, following } = await render(
				event(),
				concertsView,
				{ authenticated: false },
			)

			expect(button()).toBeNull()
			expect(following()).toBeNull()
			await fixture.component.sheet.follow()
			expect(followStore.follow).not.toHaveBeenCalled()
			await fixture.stop(true)
		}
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Fan at the limit taps Follow"
	// @spec stories/choose-a-follow-plan "Fan at the limit in the concert sheet"
	it('keeps 「Follow」 and opens the follow-limit sheet at the limit', async () => {
		const { fixture, button, published } = await render(event(), true, {
			followError: new FollowLimitReachedError(),
		})

		button()?.click()
		await tasksSettled()

		expect(button()?.textContent).toBe('discoveryConcerts.follow.action')
		const opened = published.find((m) => m instanceof FollowLimitReached)
		expect((opened as FollowLimitReached).artist).toEqual(ARTIST)
		expect(published.some((m) => m instanceof Snack)).toBe(false)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Daily cap reached"
	it('reads 「Follow」 again and says the daily cap is reached', async () => {
		const { fixture, button, published } = await render(event(), true, {
			followError: new DailyFollowCapError(),
		})

		button()?.click()
		await tasksSettled()

		expect(button()?.textContent).toBe('discoveryConcerts.follow.action')
		// The pressed button is in the open sheet, so it is told beside it.
		const note = fixture.appHost.querySelector('failure-note')
		expect(note?.textContent?.trim()).toBe('followLimit.dailyCap')
		expect(published.some((m) => m instanceof Snack)).toBe(false)
		expect(published.some((m) => m instanceof FollowLimitReached)).toBe(false)
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "The screen shows the saved value again"
	it('reads 「Follow」 again and says the follow was not saved', async () => {
		const { fixture, button, published } = await render(event(), true, {
			followError: new Error('unavailable'),
		})

		button()?.click()
		await tasksSettled()

		expect(button()?.textContent).toBe('discoveryConcerts.follow.action')
		const note = fixture.appHost.querySelector('failure-note')
		expect(note?.textContent).toContain('discovery.followFailed')
		expect(note?.textContent).toContain('failure.service.reason')
		expect(published.some((m) => m instanceof Snack)).toBe(false)
		await fixture.stop(true)
	})
})
