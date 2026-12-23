import * as fs from 'node:fs'
import * as path from 'node:path'

import type { APIRequestContext } from '@playwright/test'

/**
 * Production test data for the `open-a-shared-event-link` story: Events of a
 * test Organizer's Series for a test-only Artist, passed in by id.
 */
export const EVENTS = {
	/** An Event of a PUBLISHED PUBLIC Series. */
	public: process.env.E2E_EVENT_PUBLIC_ID ?? '',
	/** An Event of a PUBLISHED UNLISTED Series. */
	unlisted: process.env.E2E_EVENT_UNLISTED_ID ?? '',
	/** An Event of a CANCELLED (formerly PUBLIC) Series. */
	cancelled: process.env.E2E_EVENT_CANCELLED_ID ?? '',
	/** A not-yet-held Event of a PUBLISHED PUBLIC Series (its page offers sign-up). */
	upcoming: process.env.E2E_EVENT_UPCOMING_ID ?? '',
}

const API_BASE =
	process.env.PROD_API_BASE_URL ?? 'https://api.liverty-music.app'

/**
 * The fields of a Concert the assertions read, with its Series and performers
 * joined in from the response's `series` and `artists` lists.
 */
export interface ApiConcert {
	id: { value: string }
	series: { id: { value: string }; title: { value: string } }
	performers?: { id: { value: string }; name: { value: string } }[]
	listedVenueName?: { value: string }
	venue?: { name?: { value: string }; timeZone?: { value: string } }
	/** The event's date at its Venue. */
	localDate: { year: number; month: number; day: number }
	/** The event's start time at its Venue, when announced. */
	startTime?: { hours?: number; minutes?: number }
}

/** A Concert in Connect JSON: its Event and the ids of its Artists. */
interface WireConcert {
	event: {
		id: { value: string }
		seriesId: { value: string }
		listedVenueName?: { value: string }
		venue?: { name?: { value: string }; timeZone?: { value: string } }
		localDate: { value: ApiConcert['localDate'] }
		startTime?: { value?: ApiConcert['startTime'] }
	}
	artistIds?: { value: string }[]
}

/** The side lists every response that returns Concerts carries. */
interface SideLists {
	series?: ApiConcert['series'][]
	artists?: { id: { value: string }; name: { value: string } }[]
}

/** Join a wire Concert with the Series and Artists of its response. */
function joined(concert: WireConcert, lists: SideLists): ApiConcert {
	const series = (lists.series ?? []).find(
		(s) => s.id.value === concert.event.seriesId.value,
	)
	if (!series) {
		throw new Error(`response lacks series ${concert.event.seriesId.value}`)
	}
	return {
		id: concert.event.id,
		series,
		performers: (concert.artistIds ?? []).flatMap(
			(id) => (lists.artists ?? []).find((a) => a.id.value === id.value) ?? [],
		),
		listedVenueName: concert.event.listedVenueName,
		venue: concert.event.venue,
		localDate: concert.event.localDate.value,
		startTime: concert.event.startTime?.value,
	}
}

async function call<T>(
	request: APIRequestContext,
	method: string,
	body: unknown,
): Promise<T> {
	const res = await request.post(
		`${API_BASE}/liverty_music.rpc.concert.v1.ConcertService/${method}`,
		{ data: body, headers: { 'content-type': 'application/json' } },
	)
	if (!res.ok()) {
		throw new Error(`${method} failed: ${res.status()} ${await res.text()}`)
	}
	return (await res.json()) as T
}

/** ConcertService.Get, as a guest. */
export async function getConcert(
	request: APIRequestContext,
	eventId: string,
): Promise<ApiConcert> {
	const res = await call<{ concert: WireConcert } & SideLists>(request, 'Get', {
		eventId: { value: eventId },
	})
	return joined(res.concert, res)
}

/** ConcertService.ListBySeries, as a guest. */
export async function listBySeries(
	request: APIRequestContext,
	seriesId: string,
): Promise<ApiConcert[]> {
	const res = await call<{ concerts?: WireConcert[] } & SideLists>(
		request,
		'ListBySeries',
		{ seriesId: { value: seriesId } },
	)
	return (res.concerts ?? []).map((c) => joined(c, res))
}

/** The first `<meta property|name="key" content="…">` in served HTML. */
export function firstMeta(html: string, key: string): string | undefined {
	const re = new RegExp(
		`<meta\\s+(?:property|name)="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s+content="([^"]*)"`,
	)
	return (
		html
			.match(re)?.[1]
			?.replace(/&#34;|&quot;/g, '"')
			.replace(/&#39;/g, "'")
			.replace(/&lt;/g, '<')
			.replace(/&gt;/g, '>')
			// Last, so an escaped entity such as `&amp;lt;` decodes to `&lt;`.
			.replace(/&amp;/g, '&')
	)
}

/** The prod E2E test user's credentials. */
export function testUser(): { username: string; password: string } {
	const username =
		process.env.E2E_USERNAME ?? 'e2e-test-password@liverty-music.app'
	const file = path.join(
		import.meta.dirname,
		'..',
		'..',
		'.auth',
		'password.prod.md',
	)
	const password =
		process.env.E2E_PASSWORD ??
		(fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').trim() : '')
	return { username, password }
}

/**
 * Fill a Zitadel Login V2 field and submit. The submit button stays disabled
 * until the Next.js page has hydrated, so re-fill until it enables.
 */
export async function fillAndSubmit(
	page: import('@playwright/test').Page,
	selector: string,
	value: string,
): Promise<void> {
	const input = page.locator(selector).first()
	await input.waitFor({ state: 'visible' })
	const submit = page.locator('button[type="submit"]:not([disabled])').first()
	for (let attempt = 0; attempt < 10; attempt++) {
		await input.fill(value)
		try {
			await submit.waitFor({ state: 'visible', timeout: 2_000 })
			await submit.click()
			return
		} catch {
			// not hydrated yet
		}
	}
	throw new Error(`submit never enabled for ${selector}`)
}
