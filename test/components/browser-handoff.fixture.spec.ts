import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Registration } from 'aurelia'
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
import { BrowserHandoffGate } from '../../src/components/browser-handoff-gate/browser-handoff-gate'
import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import { BrowserHandoffHook } from '../../src/hooks/browser-handoff-hook'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IBrowserHandoffService } from '../../src/services/browser-handoff-service'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { jaI18n } from '../helpers/plan-fixture'
import { USER_AGENTS } from '../helpers/user-agents'

const SPEC = 'components/infrastructure/fan/web/global/browser-handoff'
const CONCERT = '/concerts/019c8655-7a05-71ef-82b4-a4ac2494e29f'

// jsdom has no popovers.
const proto = HTMLElement.prototype
const original = {
	showPopover: proto.showPopover,
	matches: Element.prototype.matches,
}
beforeAll(() => {
	proto.showPopover = function () {
		this.setAttribute('data-popover-open', '')
	}
	Element.prototype.matches = function (this: Element, selector: string) {
		if (selector === ':popover-open') {
			return this.hasAttribute('data-popover-open')
		}
		return original.matches.call(this, selector)
	} as typeof original.matches
})
afterAll(() => {
	proto.showPopover = original.showPopover
	Element.prototype.matches = original.matches
})

const mounted: { stop: (dispose?: boolean) => unknown }[] = []
afterEach(async () => {
	for (const fixture of mounted.splice(0)) await fixture.stop(true)
	Reflect.deleteProperty(navigator, 'maxTouchPoints')
	window.history.replaceState(null, '', '/')
	vi.restoreAllMocks()
})

/** The shell's entrance screen with the real service and router hook. */
async function arrive(userAgent: string, path = '/') {
	vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
	window.history.replaceState(null, '', path)
	const analytics = createMockAnalytics()
	const location = { assign: vi.fn(), replace: vi.fn() }
	const fixture = await createFixture
		.html('<browser-handoff-gate></browser-handoff-gate>')
		.deps(
			jaI18n(),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IDocumentLocation, location),
			BrowserHandoffGate,
			SvgIcon,
		)
		.build().started
	mounted.push(fixture)
	const settle = async () => {
		for (let i = 0; i < 5; i++) await Promise.resolve()
		await tasksSettled()
	}
	const hook = fixture.container.invoke(BrowserHandoffHook)
	const q = (testId: string) =>
		fixture.appHost.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
	const words = (element: Element | null | undefined) =>
		element?.textContent?.replace(/\s+/g, ' ').trim()
	return {
		analytics,
		location,
		handoff: fixture.container.get(IBrowserHandoffService),
		q,
		/** What an element says, each run of white space as one space. */
		text: (testId: string) => words(q(testId)),
		steps: () => [...(q('browser-handoff-steps')?.children ?? [])].map(words),
		/** Whether the screen of a route with this data may load. */
		async navigate(data: Record<string, unknown> = {}): Promise<boolean> {
			const allowed = hook.canLoad({}, {}, { data } as never)
			await settle()
			return allowed
		},
		isShown: () =>
			q('browser-handoff')?.hasAttribute('data-popover-open') === true,
		async tap(testId: string) {
			q(testId)?.click()
			await settle()
		},
	}
}

/** The data of a route that loads in an in-app browser (route-specs.spec.ts). */
const EXEMPT = { inAppBrowser: true }

function stubClipboard(writeText: (text: string) => Promise<void>) {
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText },
	})
}

describe('Browser handoff', () => {
	it(`@spec ${SPEC} "Welcome inside an in-app browser"`, async () => {
		const app = await arrive(USER_AGENTS.androidX)

		expect(await app.navigate()).toBe(false)

		expect(app.isShown()).toBe(true)
	})

	it(`@spec ${SPEC} "Any other address inside an in-app browser"`, async () => {
		const app = await arrive(USER_AGENTS.iphoneX, CONCERT)

		expect(await app.navigate()).toBe(false)

		expect(app.isShown()).toBe(true)
	})

	it(`@spec ${SPEC} "Signed-in fan inside an in-app browser"`, async () => {
		// The screen asks nothing about the account: it stops the Timetable,
		// which a signed-in fan lands on, like any other screen.
		const app = await arrive(USER_AGENTS.androidX, '/timetable')

		expect(await app.navigate()).toBe(false)
	})

	// The address of an exempt screen is not one to hand over: a sign-in
	// callback's works only once. Loading the top address makes it the arrival.
	it(`@spec ${SPEC} "Leaving an exempt screen"`, async () => {
		const app = await arrive(
			USER_AGENTS.androidYouTube,
			'/auth/callback?code=1',
		)
		expect(await app.navigate(EXEMPT)).toBe(true)

		expect(await app.navigate()).toBe(false)

		expect(app.location.assign).toHaveBeenCalledExactlyOnceWith('/')
		expect(app.isShown()).toBe(false)
		expect(app.analytics.capture).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "iPad inside an in-app browser"`, async () => {
		Object.defineProperty(navigator, 'maxTouchPoints', {
			configurable: true,
			value: 5,
		})
		const app = await arrive(USER_AGENTS.ipadInstagram)

		expect(await app.navigate()).toBe(false)

		expect(app.isShown()).toBe(true)
	})

	it(`@spec ${SPEC} "Usual browser"`, async () => {
		for (const userAgent of [
			USER_AGENTS.androidChrome,
			USER_AGENTS.iphoneSafari,
		]) {
			const app = await arrive(userAgent)

			expect(await app.navigate()).toBe(true)

			expect(app.isShown()).toBe(false)
		}
	})

	// An installed app's iOS user agent reads as a web view's.
	it(`@spec ${SPEC} "Installed app on iOS"`, async () => {
		const original = window.matchMedia
		vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
			...original(query),
			matches: query === '(display-mode: standalone)',
		}))
		const app = await arrive(`${USER_AGENTS.iphoneNoSafariToken} Instagram`)

		expect(await app.navigate()).toBe(true)
	})

	it(`@spec ${SPEC} "Web view that names no app"`, async () => {
		for (const userAgent of [
			USER_AGENTS.iphoneNoSafariToken,
			USER_AGENTS.androidWebView,
		]) {
			const app = await arrive(userAgent)

			expect(await app.navigate()).toBe(true)
		}
	})

	it(`@spec ${SPEC} "First sight on Android"`, async () => {
		const app = await arrive(USER_AGENTS.androidX)

		await app.navigate()

		const text = app.text('browser-handoff')
		expect(text).toContain('Liverty Music')
		expect(text).toContain('Welcome to Your GreatestLive Experience!!')
		expect(text).toContain('最高の体験のために Chrome で開いてください')
		expect(app.text('browser-handoff-copy')).toBe('URL をコピー')
		// Nothing leads on into the app.
		expect(
			app.q('browser-handoff')?.querySelectorAll('button, a'),
		).toHaveLength(1)
	})

	it(`@spec ${SPEC} "First sight on an iPhone"`, async () => {
		for (const userAgent of [USER_AGENTS.iphoneX, USER_AGENTS.ipadInstagram]) {
			Object.defineProperty(navigator, 'maxTouchPoints', {
				configurable: true,
				value: 5,
			})
			const app = await arrive(userAgent)

			await app.navigate()

			expect(app.text('browser-handoff')).toContain(
				'最高の体験のために Safari で開いてください',
			)
		}
	})

	it(`@spec ${SPEC} "YouTube on Android opens the browser by itself"`, async () => {
		const app = await arrive(
			USER_AGENTS.androidYouTube,
			'/welcome?utm_source=youtube&gclid=abc',
		)

		await app.navigate()

		const intent = `intent://${window.location.host}/welcome?utm_source=youtube&gclid=abc#Intent;scheme=https;action=android.intent.action.VIEW;end`
		expect(app.location.assign).toHaveBeenCalledExactlyOnceWith(intent)
		expect(app.q('browser-handoff-open')?.textContent?.trim()).toBe(
			'ブラウザで開く',
		)
		expect(app.q('browser-handoff-steps')).toBeNull()
	})

	it(`@spec ${SPEC} "LINE opens the browser"`, async () => {
		for (const userAgent of [USER_AGENTS.androidLine, USER_AGENTS.iphoneLine]) {
			const app = await arrive(userAgent, `${CONCERT}?utm_campaign=a%20b`)

			await app.navigate()

			expect(app.location.replace).toHaveBeenCalledExactlyOnceWith(
				`${window.location.origin}${CONCERT}?utm_campaign=a%20b&openExternalBrowser=1`,
			)
			expect(app.text('browser-handoff-open')).toBe('ブラウザで開く')
			expect(app.q('browser-handoff-steps')).toBeNull()

			await app.tap('browser-handoff-open')
			expect(app.location.replace).toHaveBeenCalledTimes(2)
		}
	})

	// LINE answered by loading the page again: asking once more would go round
	// in circles.
	it(`@spec ${SPEC} "LINE keeps the page"`, async () => {
		const writeText = vi.fn(async () => {})
		stubClipboard(writeText)
		for (const [asked, arrived] of [
			[`${CONCERT}?openExternalBrowser=1`, CONCERT],
			[
				`${CONCERT}?utm_campaign=a%20b&openExternalBrowser=1`,
				`${CONCERT}?utm_campaign=a%20b`,
			],
		]) {
			const app = await arrive(USER_AGENTS.androidLine, asked)

			await app.navigate()

			expect(app.location.replace).not.toHaveBeenCalled()
			expect(app.location.assign).not.toHaveBeenCalled()
			expect(app.q('browser-handoff-steps')).not.toBeNull()
			expect(app.q('browser-handoff-open')).toBeNull()
			await app.tap('browser-handoff-copy')
			expect(writeText).toHaveBeenLastCalledWith(
				`${window.location.origin}${arrived}`,
			)
		}
	})

	it(`@spec ${SPEC} "Steps on Android"`, async () => {
		for (const userAgent of [
			USER_AGENTS.androidX,
			USER_AGENTS.androidInstagram,
		]) {
			const app = await arrive(userAgent)

			await app.navigate()

			expect(app.steps()).toEqual([
				'メニュー ⋮ をタップ 画面の上か下のはしにあります',
				'ブラウザで開く をタップ 「Chrome で開く」などのこともあります',
			])
			expect(app.q('browser-handoff-open')).toBeNull()
			expect(app.location.assign).not.toHaveBeenCalled()
			expect(app.location.replace).not.toHaveBeenCalled()
		}
	})

	it(`@spec ${SPEC} "Steps on an iPhone"`, async () => {
		const app = await arrive(USER_AGENTS.iphoneX)

		await app.navigate()

		expect(app.steps()).toEqual([
			'メニュー … をタップ 画面の上か下のはしにあります',
			'ブラウザで開く をタップ 「Safari で開く」などのこともあります',
		])
	})

	it(`@spec ${SPEC} "What the copy is for"`, async () => {
		const byHand = await arrive(USER_AGENTS.androidX)
		await byHand.navigate()
		expect(byHand.text('browser-handoff-otherwise')).toBe(
			'メニューが見つからないときは、 URL をコピーして Chrome で開いてください',
		)

		const oneTap = await arrive(USER_AGENTS.androidYouTube)
		await oneTap.navigate()
		expect(oneTap.text('browser-handoff-otherwise')).toBe(
			'開かないときは、 URL をコピーして Chrome で開いてください',
		)
	})

	it(`@spec ${SPEC} "Copy the address"`, async () => {
		const writeText = vi.fn(async () => {})
		stubClipboard(writeText)
		const app = await arrive(
			USER_AGENTS.androidX,
			'/welcome?utm_source=x&twclid=abc',
		)
		const arrival = window.location.href
		await app.navigate()

		await app.tap('browser-handoff-copy')

		expect(writeText).toHaveBeenCalledExactlyOnceWith(arrival)
		expect(app.q('browser-handoff-copy')?.textContent?.trim()).toBe(
			'コピーしました',
		)
	})

	it(`@spec ${SPEC} "Copying fails"`, async () => {
		stubClipboard(async () => {
			throw new Error('denied')
		})
		const app = await arrive(USER_AGENTS.androidX, '/welcome?utm_source=x')
		await app.navigate()

		await app.tap('browser-handoff-copy')

		expect(app.q('browser-handoff-address')?.textContent).toBe(
			window.location.href,
		)
	})

	it(`@spec ${SPEC} "Visitor asks for the usual browser"`, async () => {
		const app = await arrive(USER_AGENTS.androidYouTube)
		await app.navigate()
		// A second screen asked for sends nothing more.
		await app.navigate()

		await app.tap('browser-handoff-open')

		expect(vi.mocked(app.analytics.capture).mock.calls).toEqual([
			['browser_handoff.shown', { app: 'youtube' }],
			['browser_handoff.chosen', { choice: 'open_in_browser' }],
		])
		expect(app.location.assign).toHaveBeenCalledTimes(2)
	})
})
