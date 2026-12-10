import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { IEventAggregator, Registration } from 'aurelia'
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
} from 'vitest'
import { IDocumentLocation } from '../../src/adapter/browser/document-location'
import { IFollowRpcClient } from '../../src/adapter/rpc/client/follow-client'
import { ILocalStorage } from '../../src/adapter/storage/local-storage'
import { BrowserHandoffDialog } from '../../src/components/browser-handoff-dialog/browser-handoff-dialog'
import type { Artist } from '../../src/entities/artist'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IAuthService } from '../../src/services/auth-service'
import {
	APPS_THAT_KEEP_INTENT_ADDRESSES,
	IBrowserHandoffService,
} from '../../src/services/browser-handoff-service'
import { IConcertStore } from '../../src/services/concert-store'
import { IErrorBoundaryService } from '../../src/services/error-boundary-service'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IFollowStore } from '../../src/services/follow-store'
import { IHapticService } from '../../src/services/haptic-service'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockErrorBoundary } from '../helpers/mock-error-boundary'
import { createMockLocalStorage } from '../helpers/mock-local-storage'
import { jaI18n, snacksOf } from '../helpers/plan-fixture'
import { USER_AGENTS } from '../helpers/user-agents'

const SPEC = 'components/infrastructure/fan/web/global/browser-handoff'
const ARTIST: Artist = { id: 'a1', name: 'The Band', mbid: '' }

// jsdom has no modal dialogs.
const dialogProto = HTMLDialogElement.prototype
const original = { showModal: dialogProto.showModal, close: dialogProto.close }
beforeAll(() => {
	dialogProto.showModal = function () {
		this.setAttribute('open', '')
	}
	dialogProto.close = function () {
		this.removeAttribute('open')
		this.dispatchEvent(new Event('close'))
	}
})
afterAll(() => {
	Object.assign(dialogProto, original)
})

const mounted: { stop: (dispose?: boolean) => unknown }[] = []
afterEach(async () => {
	for (const fixture of mounted.splice(0)) await fixture.stop(true)
	APPS_THAT_KEEP_INTENT_ADDRESSES.clear()
	localStorage.clear()
	window.history.replaceState(null, '', '/')
	vi.restoreAllMocks()
})

/** The shell's dialog over the real handoff service and follow store. */
async function open(userAgent: string, path = '/') {
	vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
	window.history.replaceState(null, '', path)
	const analytics = createMockAnalytics()
	const location = { assign: vi.fn() }
	const fixture = await createFixture
		.html('<browser-handoff-dialog></browser-handoff-dialog>')
		.deps(
			jaI18n(),
			Registration.instance(IAuthService, { isAuthenticated: false }),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IDocumentLocation, location),
			Registration.instance(ILocalStorage, createMockLocalStorage()),
			Registration.instance(IFollowRpcClient, {}),
			Registration.instance(IConcertStore, {
				invalidateFollowerCache: vi.fn(),
			}),
			Registration.instance(IFollowPlanStore, {}),
			Registration.instance(IHapticService, { confirm: vi.fn() }),
			Registration.instance(IErrorBoundaryService, createMockErrorBoundary()),
			BrowserHandoffDialog,
		)
		.build().started
	mounted.push(fixture)
	const settle = async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	const q = <T extends HTMLElement>(testId: string) =>
		fixture.appHost.querySelector<T>(`[data-testid="${testId}"]`)
	const dialog = () => q<HTMLDialogElement>('browser-handoff')
	const tap = async (testId: string) => {
		q(testId)?.click()
		await settle()
	}
	return {
		analytics,
		location,
		follows: fixture.container.get(IFollowStore),
		handoff: fixture.container.get(IBrowserHandoffService),
		snacks: snacksOf(fixture.container),
		ea: fixture.container.get(IEventAggregator),
		settle,
		q,
		isOpen: () => dialog()?.open === true,
		tap,
	}
}

describe('Browser handoff', () => {
	it(`@spec ${SPEC} "First follow on a shared Concert page"`, async () => {
		const app = await open(
			USER_AGENTS.androidX,
			'/concerts/019c8655-7a05-71ef-82b4-a4ac2494e29f',
		)

		void app.follows.follow(ARTIST)
		await app.settle()

		expect(app.isOpen()).toBe(true)
		expect(app.follows.followedIds.has(ARTIST.id)).toBe(false)
		expect(app.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'browser_handoff.shown',
			{ app: 'twitter', trigger: 'follow' },
		)
	})

	it(`@spec ${SPEC} "Continue here"`, async () => {
		const app = await open(USER_AGENTS.iphoneX)
		const followed = app.follows.follow(ARTIST)
		await app.settle()

		await app.tap('browser-handoff-continue')
		await followed

		expect(app.isOpen()).toBe(false)
		expect(app.follows.followedIds.has(ARTIST.id)).toBe(true)
		expect(app.analytics.capture).toHaveBeenCalledWith(
			'browser_handoff.chosen',
			{ choice: 'continue' },
		)
		// Not again in this visit, even with no follow left.
		await app.follows.unfollow(ARTIST.id)
		await app.handoff.confirm('get_started')
		expect(app.isOpen()).toBe(false)
	})

	it(`@spec ${SPEC} "Usual browser"`, async () => {
		for (const userAgent of [
			USER_AGENTS.androidChrome,
			USER_AGENTS.iphoneSafari,
		]) {
			const app = await open(userAgent)

			await app.handoff.confirm('get_started')

			expect(app.isOpen()).toBe(false)
			expect(app.analytics.capture).not.toHaveBeenCalled()
		}
	})

	// An installed app's iOS user agent reads as a web view's.
	it(`@spec ${SPEC} "Installed app on iOS"`, async () => {
		const original = window.matchMedia
		vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
			...original(query),
			matches: query === '(display-mode: standalone)',
		}))
		const app = await open(USER_AGENTS.iphoneNoSafariToken)

		await app.handoff.confirm('get_started')

		expect(app.isOpen()).toBe(false)
	})

	it('is not shown to a guest who already follows an artist', async () => {
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify([{ artist: ARTIST, hype: 'watch' }]),
		)
		const app = await open(USER_AGENTS.androidX)

		await app.handoff.confirm('get_started')

		expect(app.isOpen()).toBe(false)
	})

	it(`@spec ${SPEC} "Android hands over the address"`, async () => {
		const app = await open(
			USER_AGENTS.androidX,
			'/welcome?utm_source=x&twclid=abc',
		)
		void app.handoff.confirm('get_started')
		await app.settle()

		await app.tap('browser-handoff-open')

		const { host, href } = window.location
		expect(app.location.assign).toHaveBeenCalledExactlyOnceWith(
			`intent://${host}/welcome?utm_source=x&twclid=abc#Intent;scheme=https;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(href)};end`,
		)
	})

	it(`@spec ${SPEC} "Android in-app browser that keeps the address"`, async () => {
		APPS_THAT_KEEP_INTENT_ADDRESSES.add('twitter')
		const app = await open(USER_AGENTS.androidX, '/welcome?utm_source=x')
		void app.handoff.confirm('get_started')
		await app.settle()

		await app.tap('browser-handoff-open')

		expect(app.location.assign).not.toHaveBeenCalled()
		expect(app.q('browser-handoff-steps')?.textContent).toContain(
			'「ブラウザで開く」',
		)
		expect(app.q('browser-handoff-copy')?.textContent).toBe('アドレスをコピー')
	})

	it(`@spec ${SPEC} "iOS shows the way to Safari"`, async () => {
		const writeText = vi.fn(async () => {})
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText },
		})
		const app = await open(USER_AGENTS.iphoneX, '/welcome?utm_source=x')
		void app.handoff.confirm('get_started')
		await app.settle()

		await app.tap('browser-handoff-open')

		expect(app.location.assign).not.toHaveBeenCalled()
		expect(app.q('browser-handoff-steps')?.textContent).toContain(
			'「Safari で開く」',
		)
		await app.tap('browser-handoff-copy')
		expect(writeText).toHaveBeenCalledWith(window.location.href)
		expect(app.snacks.map((s) => s.message)).toEqual(['アドレスをコピーしたよ'])
	})

	it(`@spec ${SPEC} "Guest chooses the usual browser"`, async () => {
		const app = await open(USER_AGENTS.androidYouTube)
		void app.handoff.confirm('get_started')
		await app.settle()

		await app.tap('browser-handoff-open')

		expect(vi.mocked(app.analytics.capture).mock.calls).toEqual([
			['browser_handoff.shown', { app: 'youtube', trigger: 'get_started' }],
			['browser_handoff.chosen', { choice: 'open_in_browser' }],
		])
	})
})
