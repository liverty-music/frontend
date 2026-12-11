import { IRouterEvents } from '@aurelia/router'
import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IAppConfig } from '../../src/config/app-config'
import { IAdMeasurementService } from '../../src/lib/ads/ad-measurement-service'
import { ConsentChanged } from '../../src/lib/consent/consent-changed'
import { IConsentService } from '../../src/lib/consent/consent-service'
import { createTestContainer } from '../helpers/create-container'
import { createMockAppConfig } from '../helpers/mock-app-config'

const SPEC = 'components/infrastructure/fan/web/global/ad-measurement'
const IDS = {
	googleAdsTagId: 'AW-123',
	googleAdsSignUpConversionLabel: 'signUpLabel',
}
const GOOGLE = 'www.googletagmanager.com'

interface AdWindow {
	dataLayer?: IArguments[]
	gtag?: unknown
	'ga-disable-AW-123'?: boolean
}
const adWindow = () => window as unknown as AdWindow

const scripts = () => [
	...document.head.querySelectorAll<HTMLScriptElement>(
		'script[src^="https://"]',
	),
]
const scriptOf = (host: string) =>
	scripts().find((s) => new URL(s.src).host === host)
const arrive = (host: string) =>
	scriptOf(host)?.dispatchEvent(new Event('load'))

const calls = (queue: IArguments[] | undefined) =>
	(queue ?? []).map((args) => Array.from(args))
const googleConversions = () =>
	calls(adWindow().dataLayer).filter(
		([command, name]) => command === 'event' && name === 'conversion',
	)

function closePage(): void {
	for (const script of scripts()) script.remove()
	delete adWindow().dataLayer
	delete adWindow().gtag
	delete adWindow()['ga-disable-AW-123']
}

/** One page load: a new app over the same browser storage. */
function pageLoad(path: string, { analytics = true } = {}) {
	closePage()
	window.history.replaceState(null, '', path)
	const consent = { analytics }
	let navigationEnd = () => {}
	const container = createTestContainer(
		Registration.instance(IConsentService, consent),
		Registration.instance(IRouterEvents, {
			subscribe: (_: string, handler: () => void) => {
				navigationEnd = handler
				return { dispose: () => {} }
			},
		}),
	)
	// createTestContainer's own config comes first and wins, so read the tags
	// from a child that registers this one.
	const child = container.createChild()
	child.register(Registration.instance(IAppConfig, createMockAppConfig(IDS)))
	const ads = child.get(IAdMeasurementService)
	return {
		ads,
		navigate(to: string) {
			window.history.replaceState(null, '', to)
			navigationEnd()
		},
		setAnalytics(on: boolean) {
			consent.analytics = on
			child
				.get(IEventAggregator)
				.publish(new ConsentChanged({ analytics: on, sessionReplay: false }))
		},
	}
}

describe('AdMeasurementService', () => {
	beforeEach(() => {
		localStorage.clear()
		sessionStorage.clear()
	})

	afterEach(() => {
		closePage()
		window.history.replaceState(null, '', '/')
	})

	it(`@spec ${SPEC} "Analytics off"`, () => {
		const app = pageLoad('/welcome?gclid=abc', { analytics: false })

		app.ads.open()
		app.ads.signUpCompleted('user-1')
		app.navigate('/timetable')

		expect(scripts()).toEqual([])
		expect(adWindow().dataLayer).toBeUndefined()
	})

	it(`@spec ${SPEC} "Analytics on"`, () => {
		const app = pageLoad('/welcome?gclid=abc')
		// Nothing before the first screen is drawn.
		expect(scripts()).toEqual([])

		app.ads.open()

		expect(scripts().map((s) => s.src)).toEqual([
			'https://www.googletagmanager.com/gtag/js?id=AW-123',
		])
	})

	it(`@spec ${SPEC} "New account from a Google ad"`, () => {
		// The sign-up returns through the callback, whose address holds a code.
		const app = pageLoad('/auth/callback?code=secret&state=s')
		app.ads.open()
		app.ads.signUpCompleted('user-1')
		expect(scripts()).toEqual([])

		app.navigate('/timetable')
		arrive(GOOGLE)
		app.navigate('/discovery')

		expect(googleConversions()).toEqual([
			['event', 'conversion', { send_to: 'AW-123/signUpLabel' }],
		])
	})

	it(`@spec ${SPEC} "Sign-in"`, () => {
		const app = pageLoad('/timetable')

		app.ads.open()
		arrive(GOOGLE)

		expect(googleConversions()).toEqual([])
	})

	it(`@spec ${SPEC} "Reload after sign-up"`, () => {
		const first = pageLoad('/timetable')
		first.ads.signUpCompleted('user-1')
		first.ads.open()
		arrive(GOOGLE)
		expect(googleConversions()).toHaveLength(1)

		pageLoad('/timetable').ads.open()
		arrive(GOOGLE)

		expect(googleConversions()).toEqual([])
	})

	it('stops the tag when Analytics is turned off, and reports nothing waiting', () => {
		const app = pageLoad('/timetable')
		app.ads.open()
		arrive(GOOGLE)

		app.setAnalytics(false)
		app.ads.signUpCompleted('user-1')

		expect(adWindow()['ga-disable-AW-123']).toBe(true)
		expect(calls(adWindow().dataLayer).at(-1)).toEqual([
			'consent',
			'update',
			{
				ad_storage: 'denied',
				ad_user_data: 'denied',
				ad_personalization: 'denied',
				analytics_storage: 'denied',
			},
		])
		expect(googleConversions()).toEqual([])
	})

	it('stops a tag that arrives after Analytics was turned off', () => {
		const app = pageLoad('/timetable')
		app.ads.open()

		app.setAnalytics(false)
		arrive(GOOGLE)

		expect(adWindow()['ga-disable-AW-123']).toBe(true)
	})

	it('loads the tag from the next screen after Analytics is turned on', () => {
		const app = pageLoad('/settings', { analytics: false })
		app.ads.open()

		app.setAnalytics(true)
		expect(scripts()).toEqual([])
		app.navigate('/timetable')

		expect(scripts()).toHaveLength(1)
	})
})
