import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	__resetAppConfigForTests,
	type AppConfig,
	getAppConfig,
	loadAppConfig,
	validateEnvironmentMatchesHost,
} from './app-config'

const validConfig: AppConfig = {
	environment: 'dev',
	apiBaseUrl: 'https://api.dev.liverty-music.app',
	zitadelIssuer: 'https://auth.dev.liverty-music.app',
	zitadelClientId: '371355407710421859',
	zitadelOrgId: '371348346264093539',
	vapidPublicKey: 'BNg-test-key',
	previewArtistIds: ['019c8655-7a05-71ef-82b4-a4ac2494e29f'],
	previewArtistNames: ['Mrs. GREEN APPLE'],
	logLevel: 'debug',
	internalTrafficUserIds: [],
	rpcTimeoutMs: 10_000,
}

function mockFetchJson(body: unknown, ok = true, status = 200): void {
	globalThis.fetch = vi.fn().mockResolvedValue({
		ok,
		status,
		statusText: ok ? 'OK' : 'Not Found',
		json: vi.fn().mockResolvedValue(body),
	}) as typeof globalThis.fetch
}

function mockFetchError(err: Error): void {
	globalThis.fetch = vi.fn().mockRejectedValue(err) as typeof globalThis.fetch
}

describe('app-config', () => {
	beforeEach(() => {
		__resetAppConfigForTests()
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('loadAppConfig', () => {
		it('resolves a valid config and caches it', async () => {
			mockFetchJson(validConfig)
			const result = await loadAppConfig()
			expect(result.environment).toBe('dev')
			expect(result.apiBaseUrl).toBe('https://api.dev.liverty-music.app')
			expect(getAppConfig()).toBe(result)
		})

		it('throws when fetch returns non-2xx', async () => {
			mockFetchJson({}, false, 404)
			await expect(loadAppConfig()).rejects.toThrow(/HTTP 404/)
		})

		it('throws when fetch rejects', async () => {
			mockFetchError(new Error('network down'))
			await expect(loadAppConfig()).rejects.toThrow(/network down/)
		})

		it('throws when JSON parsing fails', async () => {
			globalThis.fetch = vi.fn().mockResolvedValue({
				ok: true,
				status: 200,
				statusText: 'OK',
				json: vi.fn().mockRejectedValue(new Error('unexpected token')),
			}) as typeof globalThis.fetch
			await expect(loadAppConfig()).rejects.toThrow(/parse failed/)
		})

		it('throws when top-level value is not a JSON object', async () => {
			mockFetchJson([])
			await expect(loadAppConfig()).rejects.toThrow(/JSON object/)
		})

		it.each([
			'environment',
			'apiBaseUrl',
			'zitadelIssuer',
			'zitadelClientId',
			'zitadelOrgId',
			'vapidPublicKey',
			'logLevel',
		])('throws when required field %s is missing', async (field) => {
			const partial = { ...validConfig } as Record<string, unknown>
			delete partial[field]
			mockFetchJson(partial)
			await expect(loadAppConfig()).rejects.toThrow(
				new RegExp(`missing or empty required field: ${field}`),
			)
		})

		it('throws on invalid environment value', async () => {
			mockFetchJson({ ...validConfig, environment: 'qa' })
			await expect(loadAppConfig()).rejects.toThrow(
				/environment must be one of/,
			)
		})

		it('throws on invalid logLevel value', async () => {
			mockFetchJson({ ...validConfig, logLevel: 'verbose' })
			await expect(loadAppConfig()).rejects.toThrow(/logLevel must be one of/)
		})

		it('throws when preview ID and name arrays differ in length', async () => {
			mockFetchJson({
				...validConfig,
				previewArtistIds: ['a', 'b'],
				previewArtistNames: ['x'],
			})
			await expect(loadAppConfig()).rejects.toThrow(/length mismatch/)
		})

		it('defaults internalTrafficUserIds to an empty array when the field is absent', async () => {
			const partial = { ...validConfig } as Record<string, unknown>
			delete partial.internalTrafficUserIds
			mockFetchJson(partial)
			const result = await loadAppConfig()
			expect(result.internalTrafficUserIds).toEqual([])
		})

		it('passes through a populated internalTrafficUserIds allowlist', async () => {
			mockFetchJson({
				...validConfig,
				internalTrafficUserIds: ['staff-1', 'staff-2'],
			})
			const result = await loadAppConfig()
			expect(result.internalTrafficUserIds).toEqual(['staff-1', 'staff-2'])
		})

		it('throws when internalTrafficUserIds is present but not an array', async () => {
			mockFetchJson({ ...validConfig, internalTrafficUserIds: 'staff-1' })
			await expect(loadAppConfig()).rejects.toThrow(
				/internalTrafficUserIds.*must be an array/,
			)
		})

		it('throws when internalTrafficUserIds contains a non-string element', async () => {
			mockFetchJson({ ...validConfig, internalTrafficUserIds: ['staff-1', 42] })
			await expect(loadAppConfig()).rejects.toThrow(
				/internalTrafficUserIds.*non-string element/,
			)
		})

		it('uses a valid rpcTimeoutMs value from config', async () => {
			mockFetchJson({ ...validConfig, rpcTimeoutMs: 15_000 })
			const result = await loadAppConfig()
			expect(result.rpcTimeoutMs).toBe(15_000)
		})

		it('defaults rpcTimeoutMs to 10s when the field is absent', async () => {
			const partial = { ...validConfig } as Record<string, unknown>
			delete partial.rpcTimeoutMs
			mockFetchJson(partial)
			const result = await loadAppConfig()
			expect(result.rpcTimeoutMs).toBe(10_000)
		})

		it.each([
			['zero', 0],
			['negative', -1],
			['non-numeric', 'soon'],
			['NaN', Number.NaN],
			['infinite', Number.POSITIVE_INFINITY],
			['null', null],
		])(
			'falls back to 10s (without failing bootstrap) when rpcTimeoutMs is %s',
			async (_label, value) => {
				mockFetchJson({ ...validConfig, rpcTimeoutMs: value })
				const result = await loadAppConfig()
				expect(result.rpcTimeoutMs).toBe(10_000)
			},
		)
	})

	describe('API address by page host', () => {
		const originalLocation = window.location

		afterEach(() => {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			})
		})

		function setHostname(hostname: string): void {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: { ...originalLocation, hostname },
			})
		}

		const prodConfig = {
			...validConfig,
			environment: 'prod',
			apiBaseUrl: 'https://api.liverty-music.app',
		}

		// @spec components/infrastructure/fan/web/global/app-shell "Loaded from the preview address"
		it('uses the preview API when loaded from the preview host', async () => {
			setHostname('preview.liverty-music.app')
			mockFetchJson(prodConfig)
			const result = await loadAppConfig()
			expect(result.apiBaseUrl).toBe('https://api.preview.liverty-music.app')
		})

		// @spec components/infrastructure/fan/web/global/app-shell "Loaded from the production address"
		it('keeps apiBaseUrl from config.json when loaded from the production host', async () => {
			setHostname('liverty-music.app')
			mockFetchJson(prodConfig)
			const result = await loadAppConfig()
			expect(result.apiBaseUrl).toBe('https://api.liverty-music.app')
		})
	})

	describe('ad tag ids', () => {
		const prod = { ...validConfig, environment: 'prod' }
		const ids = {
			googleAdsTagId: 'AW-1',
			googleAdsSignUpConversionLabel: 'label',
			xPixelId: 'pix',
			xSignUpEventId: 'tw-pix-1',
		}

		it.each(Object.keys(ids))(
			'fails the fan app start in prod without %s',
			async (field) => {
				mockFetchJson({ ...prod, ...ids, [field]: undefined })

				await expect(loadAppConfig({ requireAdIds: true })).rejects.toThrow(
					field,
				)
			},
		)

		it('reads the four ids', async () => {
			mockFetchJson({ ...prod, ...ids })

			expect(await loadAppConfig({ requireAdIds: true })).toMatchObject(ids)
		})

		it('does not require them outside prod', async () => {
			mockFetchJson(validConfig)

			await expect(loadAppConfig({ requireAdIds: true })).resolves.toBeDefined()
		})

		it('does not require them of the consoles, which run no ad tags', async () => {
			mockFetchJson(prod)

			await expect(loadAppConfig()).resolves.toBeDefined()
		})
	})

	describe('getAppConfig', () => {
		it('throws before loadAppConfig completes', () => {
			expect(() => getAppConfig()).toThrow(
				/loadAppConfig\(\) must resolve before/,
			)
		})
	})

	describe('validateEnvironmentMatchesHost', () => {
		const originalLocation = window.location

		afterEach(() => {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: originalLocation,
			})
		})

		function setHostname(hostname: string): void {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: { ...originalLocation, hostname },
			})
		}

		it('passes when host and environment agree (prod)', () => {
			setHostname('liverty-music.app')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'prod' }),
			).not.toThrow()
		})

		it('passes when host and environment agree (dev)', () => {
			setHostname('dev.liverty-music.app')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'dev' }),
			).not.toThrow()
		})

		it('throws when prod host serves dev config', () => {
			setHostname('liverty-music.app')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'dev' }),
			).toThrow(/host 'liverty-music.app' expects environment 'prod'/)
		})

		// @spec components/infrastructure/fan/web/global/app-shell "Production configuration on the preview address"
		it('passes when the preview host serves prod config', () => {
			setHostname('preview.liverty-music.app')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'prod' }),
			).not.toThrow()
		})

		// @spec components/infrastructure/fan/web/global/app-shell "Other environment's configuration on the preview address"
		it('throws when the preview host serves dev config', () => {
			setHostname('preview.liverty-music.app')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'dev' }),
			).toThrow(/host 'preview.liverty-music.app' expects environment 'prod'/)
		})

		it('skips check for unknown host (localhost)', () => {
			setHostname('localhost')
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'dev' }),
			).not.toThrow()
			expect(() =>
				validateEnvironmentMatchesHost({ ...validConfig, environment: 'prod' }),
			).not.toThrow()
		})
	})
})
