import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	__resetAppConfigForTests,
	loadAppConfig,
} from '../../../shared/config/app-config'

/**
 * Focused coverage for the `requireOrgId` contract added by OpenSpec change
 * `organizer-console`: the consumer SPA and admin console require a fixed
 * `zitadelOrgId`, while the organizer console (which pins the Organization per
 * session by org-pinned entry) loads with `requireOrgId: false` and tolerates
 * its absence.
 */
const SHELL = 'components/infrastructure/fan/web/global/app-shell'
const WORKER = 'components/infrastructure/fan/web/global/service-worker'

const BASE_CONFIG = {
	environment: 'dev',
	apiBaseUrl: 'https://api.test.local',
	zitadelIssuer: 'https://auth.test.local',
	zitadelClientId: 'client-123',
	vapidPublicKey: 'vapid-123',
	previewArtistIds: [],
	previewArtistNames: [],
	logLevel: 'warn',
}

function mockConfigFetch(body: Record<string, unknown>): void {
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			statusText: 'OK',
			text: async () => JSON.stringify(body),
		}),
	)
}

describe('loadAppConfig — zitadelOrgId requirement', () => {
	beforeEach(() => {
		__resetAppConfigForTests()
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		__resetAppConfigForTests()
	})

	it('rejects a config missing zitadelOrgId by default (consumer/admin contract)', async () => {
		mockConfigFetch(BASE_CONFIG)
		await expect(loadAppConfig()).rejects.toThrow(/zitadelOrgId/)
	})

	// @spec stories/sign-in-as-organizer "One OIDC client serves all Organizations"
	it('accepts a config missing zitadelOrgId when requireOrgId is false (organizer)', async () => {
		mockConfigFetch(BASE_CONFIG)
		const config = await loadAppConfig({ requireOrgId: false })
		expect(config.zitadelOrgId).toBeUndefined()
		expect(config.zitadelClientId).toBe('client-123')
	})

	it('preserves a present zitadelOrgId even when it is not required', async () => {
		mockConfigFetch({ ...BASE_CONFIG, zitadelOrgId: 'org-abc' })
		const config = await loadAppConfig({ requireOrgId: false })
		expect(config.zitadelOrgId).toBe('org-abc')
	})
})

/**
 * The `receptionBaseUrl` contract added by OpenSpec change
 * `isolate-venue-reception`: the organizer console builds Scanner link URLs
 * on the reception origin, so it requires the field; the consumer and admin
 * configs omit it.
 */
describe('loadAppConfig — receptionBaseUrl', () => {
	beforeEach(() => {
		__resetAppConfigForTests()
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		__resetAppConfigForTests()
	})

	it('is optional by default (consumer/admin contract)', async () => {
		mockConfigFetch({ ...BASE_CONFIG, zitadelOrgId: 'org-abc' })
		const config = await loadAppConfig()
		expect(config.receptionBaseUrl).toBeUndefined()
	})

	it('rejects a config missing it when required (organizer)', async () => {
		mockConfigFetch(BASE_CONFIG)
		await expect(
			loadAppConfig({ requireOrgId: false, requireReceptionBaseUrl: true }),
		).rejects.toThrow(/receptionBaseUrl/)
	})

	it('keeps the origin without a trailing slash', async () => {
		mockConfigFetch({
			...BASE_CONFIG,
			receptionBaseUrl: 'https://reception.test.local/',
		})
		const config = await loadAppConfig({
			requireOrgId: false,
			requireReceptionBaseUrl: true,
		})
		expect(config.receptionBaseUrl).toBe('https://reception.test.local')
	})

	it('rejects a value that is not an absolute http(s) URL', async () => {
		mockConfigFetch({
			...BASE_CONFIG,
			receptionBaseUrl: 'reception.test.local',
		})
		await expect(
			loadAppConfig({ requireOrgId: false, requireReceptionBaseUrl: true }),
		).rejects.toThrow(/absolute URL/)
	})
})

describe('loadAppConfig — request started by the entry', () => {
	beforeEach(() => {
		__resetAppConfigForTests()
		stubPage()
	})

	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	/**
	 * Answers `/config.json` like a browser: the signal also ends reading the
	 * body. Returns the end of the request's time limit, for the test to reach.
	 */
	function answerConfig(answer: 'whole' | 'without its end'): () => void {
		const limit = new AbortController()
		vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
		const bytes = new TextEncoder().encode(
			JSON.stringify({ ...BASE_CONFIG, zitadelOrgId: 'org-1' }),
		)
		const body = new ReadableStream<Uint8Array>(
			{
				start: (controller) =>
					limit.signal.addEventListener('abort', () =>
						controller.error(limit.signal.reason),
					),
				pull: (controller) => {
					if (answer === 'without its end') {
						controller.enqueue(bytes.slice(0, 10))
						return new Promise<void>(() => {})
					}
					controller.enqueue(bytes)
					controller.close()
				},
			},
			{ highWaterMark: 0 },
		)
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
		return () =>
			limit.abort(new DOMException('signal timed out', 'TimeoutError'))
	}

	/** The entry page as the loader reads it: which build it names, if any. */
	function stubPage(build?: string): void {
		vi.stubGlobal('document', {
			querySelector: (selector: string) =>
				selector === 'meta[name="app-build"]' && build
					? { content: build }
					: null,
		})
	}

	/** Runs the script `index.html` loads before the app's own files. */
	function runConfigPrefetch(): Promise<unknown> {
		const source = readFileSync(
			join(process.cwd(), 'public/config-prefetch.js'),
			'utf8',
		)
		new Function('window', source)(globalThis)
		return (globalThis as unknown as { __buildConfigAnswer: Promise<unknown> })
			.__buildConfigAnswer
	}

	it(`takes over the answer the entry's request got, after the limit has passed @spec ${SHELL} "The app's files load slowly"`, async () => {
		const reachLimit = answerConfig('whole')
		await runConfigPrefetch()
		reachLimit()

		const config = await loadAppConfig()

		expect(fetch).toHaveBeenCalledOnce()
		expect(config.apiBaseUrl).toBe('https://api.test.local')
		expect(
			(globalThis as { __buildConfigAnswer?: unknown }).__buildConfigAnswer,
		).toBeUndefined()
	})

	describe('on a page that names its build', () => {
		const ADDRESS = '/config.json?build=v%202'

		beforeEach(() => {
			stubPage('v 2')
		})

		it.each(['the entry', 'the app'])(
			`asks for that build's config, requested by %s @spec ${WORKER} "First start after a release"`,
			async (requester) => {
				answerConfig('whole')
				if (requester === 'the entry') await runConfigPrefetch()

				await loadAppConfig()

				expect(fetch).toHaveBeenCalledExactlyOnceWith(
					ADDRESS,
					expect.anything(),
				)
			},
		)

		it(`does not take over the answer an earlier release's script got @spec ${WORKER} "First start after a release"`, async () => {
			answerConfig('whole')
			const holder = globalThis as { __configAnswer?: Promise<unknown> }
			// The worker in control answers the old script from its precache; it
			// asked for `/config.json`, so its answer is the kept copy's.
			holder.__configAnswer = Promise.reject(new Error('another build'))
			holder.__configAnswer.catch(() => {})

			await loadAppConfig()

			expect(fetch).toHaveBeenCalledExactlyOnceWith(ADDRESS, expect.anything())
			delete holder.__configAnswer
		})
	})

	it.each(['the entry', 'the app'])(
		`reports a timeout when the end of the answer does not arrive, requested by %s @spec ${SHELL} "Configuration request times out"`,
		async (requester) => {
			const reachLimit = answerConfig('without its end')
			if (requester === 'the entry') void runConfigPrefetch()
			const config = loadAppConfig()
			reachLimit()

			await expect(config).rejects.toMatchObject({
				diagnosis: 'config.json: timeout',
			})
		},
	)

	it("fetches by itself when the entry's script is of an older release", async () => {
		// v1.210.2 and before: a `Response`, under another name. The service
		// worker of that release still serves its script to the new app.
		const window = globalThis as { __configRequest?: Promise<Response> }
		window.__configRequest = Promise.resolve(new Response('{}'))
		mockConfigFetch({ ...BASE_CONFIG, zitadelOrgId: 'org-1' })

		const config = await loadAppConfig()

		expect(fetch).toHaveBeenCalledOnce()
		expect(config.apiBaseUrl).toBe('https://api.test.local')
		delete window.__configRequest
	})

	it('fetches by itself when no request was started', async () => {
		mockConfigFetch({ ...BASE_CONFIG, zitadelOrgId: 'org-1' })

		await loadAppConfig()

		expect(fetch).toHaveBeenCalledOnce()
	})
})

describe('loadAppConfig — unreadable body', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
		__resetAppConfigForTests()
	})

	it('keeps the parse error as the cause', async () => {
		__resetAppConfigForTests()
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				status: 200,
				statusText: 'OK',
				text: async () => '<!doctype html>',
			}),
		)

		await expect(loadAppConfig()).rejects.toMatchObject({
			message: expect.stringMatching(/^config\.json parse failed: /),
			diagnosis: 'config.json: not a JSON document',
			cause: expect.any(SyntaxError),
		})
	})
})
