import type { Page } from '@playwright/test'

import { concertWire } from './concert-wire'
import { fakeId } from './fake-id'
import {
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	type FanRpcAnswer,
	mockFanRpc,
	type RpcCall,
	type RpcReply,
	seedSignedIn,
} from './fan-auth'
import { localDate } from './timetable'

/**
 * A signed-in fan's backend that can be made to fail, for specs about what the
 * fan is told: which methods fail, and how.
 */

/** How a call fails: an answer, no answer at all, or one that never comes. */
export type Failure = RpcReply | 'no answer' | 'never'

export const INTERNAL = connectError('internal', 500)
export const TOO_MANY = connectError('resource_exhausted', 429)

export const ARTIST = { id: fakeId('failing-artist'), name: 'ヨルシカ' }
export const CONCERT_ID = fakeId('failing-concert')

/** One concert of the artist, `offset` days from today. */
function concertOn(offset: number) {
	return {
		id: { value: CONCERT_ID },
		performers: [
			{
				id: { value: ARTIST.id },
				name: { value: ARTIST.name },
				mbid: { value: '' },
			},
		],
		series: {
			id: { value: fakeId('failing-series') },
			title: { value: '月と猫のダンス' },
		},
		localDate: localDate(offset),
		venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
		sourceUrl: { value: 'https://example.com' },
	}
}

const USER = {
	user: {
		id: { value: FAN_SUB },
		email: { value: FAN_EMAIL },
		preferredLanguage: 'ja',
		home: { countryCode: 'JP', level1: 'JP-13' },
	},
}

export interface FailingServer {
	/** Every call, those that failed included, in order. */
	readonly calls: RpcCall[]
	/** Calls of `methods` fail with `failure` from now on; the others work. */
	fail(failure: Failure, ...methods: string[]): void
	/** Every call works. */
	recover(): void
	/** The calls of one method so far. */
	count(method: string): number
}

/** The fan's signed-in app against a backend that works until told to fail. */
export async function openFailingServer(
	page: Page,
	{
		language = 'ja',
		answers = {},
		signIn = (p) =>
			p.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL }),
	}: {
		language?: 'ja' | 'en'
		answers?: Record<string, FanRpcAnswer>
		/** Signs the fan in; by default on every load of the app. */
		signIn?: (page: Page) => Promise<unknown>
	} = {},
): Promise<FailingServer> {
	await signIn(page)
	await page.addInitScript((lng) => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('onboarding.helpSeen:timetable', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
		localStorage.setItem('language', lng)
	}, language)
	await mockFanRpc(page, {
		'UserService/Get': {
			user: { ...USER.user, preferredLanguage: language },
		},
		'FollowService/List': {
			artists: [
				{
					artist: { id: { value: ARTIST.id }, name: { value: ARTIST.name } },
					hype: 'HYPE_TYPE_HOME',
				},
			],
		},
		'ConcertService/ListFollowed': concertWire({
			groups: [
				{ date: localDate(3), home: [concertOn(3)], nearby: [], away: [] },
			],
		}),
		'ConcertService/Get': concertWire({ concert: concertOn(3) }),
		'ArtistService/ListTop': {
			artists: [
				{
					id: { value: fakeId('failing-top') },
					name: { value: 'Vaundy' },
					mbid: { value: '' },
				},
			],
		},
		...answers,
	})

	const calls: RpcCall[] = []
	let failure: Failure = INTERNAL
	let failing = new Set<string>()
	// Registered after the working backend, so it is asked first.
	await page.route('**/liverty_music.rpc.**', async (route) => {
		const method =
			/\.(\w+\/\w+)$/.exec(new URL(route.request().url()).pathname)?.[1] ?? ''
		calls.push({ method, body: route.request().postDataJSON() ?? {} })
		if (!failing.has(method)) return route.fallback()
		if (failure === 'never') return
		if (failure === 'no answer') return route.abort('failed')
		return route.fulfill({ status: failure.status, json: failure.body })
	})
	return {
		calls,
		fail(next, ...methods) {
			failure = next
			failing = new Set(methods)
		},
		recover() {
			failing = new Set()
		},
		count: (method) => calls.filter((call) => call.method === method).length,
	}
}
