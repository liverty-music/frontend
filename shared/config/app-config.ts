import { DI } from 'aurelia'

import { KNOWN_HOSTS, PREVIEW_API_BASE_URL, PREVIEW_HOST } from './known-hosts'
import { configReadError, StartupError } from './startup-error'

export { KNOWN_HOSTS } from './known-hosts'

/**
 * Shape of `/config.json` — the runtime environment configuration document
 * fetched at bootstrap and registered as a DI singleton via `IAppConfig`.
 *
 * Single source of truth for the contract between the SPA bundle and any
 * environment that serves `/config.json`. See `frontend-runtime-config`
 * capability spec for the normative requirements.
 */
export interface AppConfig {
	readonly environment: 'dev' | 'staging' | 'prod'
	readonly apiBaseUrl: string
	/**
	 * Base URL of the dedicated admin API host (`api.admin.{env}`), served by
	 * the backend's separate admin Connect server. Read only by the admin
	 * console's admin RPC clients (e.g. ConcertModerationService); the consumer
	 * SPA ignores it and keeps calling `apiBaseUrl`. Optional for backward
	 * compatibility — when absent, admin clients fall back to `apiBaseUrl`.
	 */
	readonly adminApiBaseUrl?: string
	/**
	 * Origin of the reception app (`https://reception.{domain}`), on which the
	 * organizer console builds Scanner link URLs (`<receptionBaseUrl>/#<token>`).
	 * Required by the organizer console (it loads config with
	 * `requireReceptionBaseUrl: true`); absent from the consumer and admin
	 * ConfigMaps, which ignore it. See OpenSpec change `isolate-venue-reception`.
	 */
	readonly receptionBaseUrl?: string
	readonly zitadelIssuer: string
	readonly zitadelClientId: string
	/**
	 * Fixed Zitadel organization id whose login policy sign-in is scoped to
	 * (via the `urn:zitadel:iam:org:id:<id>` scope). Required for the consumer
	 * SPA and admin console — both pin a single org at build/deploy time.
	 *
	 * Optional because the organizer console omits it by contract: one client
	 * serves every Organizer's Organization and the org is pinned per session by
	 * org-pinned entry (an org handle), not baked into config. The organizer
	 * entry loads config with `requireOrgId: false` and folds the
	 * runtime-resolved org id in before registering it. See OpenSpec change
	 * `organizer-console`.
	 */
	readonly zitadelOrgId?: string
	/**
	 * Primary domain of the Zitadel organization sign-in is scoped to (via the
	 * `urn:zitadel:iam:org:domain:primary:<domain>` scope), as an alternative to
	 * `zitadelOrgId`. Never read from `config.json`: the organizer console sets
	 * it at runtime when its address or the device names the Organizer by short
	 * name (`organizer/services/org-handle.ts`). See OpenSpec change
	 * `reuse-fan-email-for-organizer-sign-in`, design D4.
	 */
	readonly zitadelOrgPrimaryDomain?: string
	readonly vapidPublicKey: string
	/**
	 * Stripe publishable key (`pk_live_…` / `pk_test_…`) used to initialize
	 * Stripe.js in the browser for the lottery card-authorization flow. This is
	 * a *publishable* key by design — safe to ship to the client — but its value
	 * is provisioned externally per environment by ops (written into the
	 * `config.json` ConfigMap by cloud-provisioning); it MUST NOT be hardcoded in
	 * the bundle. Optional: absent from every ConfigMap until the lottery feature
	 * is enabled for an environment. When absent (or empty), the lottery apply
	 * flow surfaces a "payment unavailable" state instead of crashing, mirroring
	 * the nil-config posture of `posthogProjectKey`.
	 */
	readonly stripePublishableKey?: string
	readonly previewArtistIds: readonly string[]
	readonly previewArtistNames: readonly string[]
	readonly logLevel: 'trace' | 'debug' | 'info' | 'warn' | 'error'
	/**
	 * PostHog Cloud EU ingestion host. Optional — when omitted the
	 * AnalyticsService falls back to the EU default
	 * (`https://eu.i.posthog.com`). Kept independent from
	 * `posthogProjectKey` so a future regional override can flip the host
	 * without forcing a key rotation.
	 */
	readonly posthogApiHost?: string
	/**
	 * PostHog public project API key. Optional — when omitted (or empty)
	 * the AnalyticsService runs in nil-config mode: no SDK init, no
	 * network calls, every capture is debug-logged and dropped. Mirrors
	 * the backend's `client == nil` posture so missing analytics never
	 * breaks the product surface. The cloud-provisioning ConfigMap that
	 * serves `/config.json` will populate this in a follow-up PR.
	 */
	readonly posthogProjectKey?: string
	/**
	 * Allowlist of internal platform `UserId`s whose analytics should be
	 * tagged with `internal_traffic: true` so production funnels / retention
	 * can filter out staff / E2E sessions WITHOUT discarding the data. This is
	 * the STABLE internal-identity marker mandated by the product-analytics
	 * spec — an explicit configured list of user ids, NOT a heuristic.
	 *
	 * Populated per-environment by ops via `config.json`. Defaults to an empty
	 * array when absent: a missing field is a strict no-op (no user is ever
	 * tagged), never a crash.
	 */
	readonly internalTrafficUserIds: readonly string[]
	/**
	 * Semver release tag for the deployed image (e.g. `"v1.26.0"`). Written by
	 * the prod pin-bump workflow into the per-environment config.json ConfigMap.
	 * Optional — a local build names none; the Settings UI then renders `—` and
	 * analytics events state no release.
	 */
	readonly releaseVersion?: string
	/**
	 * Default client-side deadline (in milliseconds) applied to every
	 * Connect-RPC call issued through the shared transports (fan-web, admin,
	 * organizer), so a hung backend fails within a known window instead of
	 * leaving the request pending indefinitely.
	 *
	 * The `config.json` field is optional — a missing or malformed value falls
	 * back to {@link DEFAULT_RPC_TIMEOUT_MS} during validation, so the resolved
	 * config always carries a concrete positive number (mirrors the always-
	 * defaulted `internalTrafficUserIds`). Kept runtime-configurable so the
	 * value can be tuned per environment via the ConfigMap without a rebuild.
	 */
	readonly rpcTimeoutMs: number
}

export const IAppConfig = DI.createInterface<AppConfig>('IAppConfig')

const VALID_ENVIRONMENTS = ['dev', 'staging', 'prod'] as const
const VALID_LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error'] as const

let _config: AppConfig | null = null
let _inflight: Promise<AppConfig> | null = null

/** Bounded wall-clock for the bootstrap `/config.json` fetch so a hung
 *  endpoint fails closed (showStaticErrorPage) within a known window
 *  rather than leaving the user staring at a blank page indefinitely. */
const CONFIG_FETCH_TIMEOUT_MS = 5_000

/** Built-in fallback for the default RPC deadline (10 s) when `/config.json`
 *  omits `rpcTimeoutMs` or supplies a non-positive / non-numeric value. */
export const DEFAULT_RPC_TIMEOUT_MS = 10_000

/**
 * Options for {@link loadAppConfig}.
 */
export interface LoadAppConfigOptions {
	/**
	 * Whether `zitadelOrgId` is a required field. Defaults to `true` (the
	 * consumer SPA and admin console both pin a fixed org). The organizer
	 * console passes `false`: it omits a fixed org id and pins the Organization per
	 * session by org-pinned entry. See OpenSpec change `organizer-console`.
	 */
	readonly requireOrgId?: boolean
	/**
	 * Whether `receptionBaseUrl` is a required field. Defaults to `false`; the
	 * organizer console passes `true` because it builds Scanner link URLs on
	 * that origin. See OpenSpec change `isolate-venue-reception`.
	 */
	readonly requireReceptionBaseUrl?: boolean
}

/**
 * Fetches `/config.json`, validates the schema, and caches the result for
 * synchronous access via {@link getAppConfig}. MUST be awaited before
 * `Aurelia.start()` and before any module-level code that calls
 * `getAppConfig()` evaluates.
 */
export function loadAppConfig(
	options?: LoadAppConfigOptions,
): Promise<AppConfig> {
	if (_config) return Promise.resolve(_config)
	if (_inflight) return _inflight
	_inflight = doLoadAppConfig(options).finally(() => {
		_inflight = null
	})
	return _inflight
}

/**
 * The whole answer to a `/config.json` request. The request's time limit also
 * covers reading the body, so whoever starts the request reads the body to its
 * end at once and hands over this, never a `Response` still to be read.
 */
interface ConfigAnswer {
	readonly ok: boolean
	readonly status: number
	readonly statusText: string
	readonly body: string
}

/**
 * The `/config.json` request the fan app's `index.html` starts while it is
 * parsed (`public/config-prefetch.js`), handed over once; null where no page
 * started one (the admin and organizer consoles, tests) or the script is of a
 * release that hands over something else.
 */
function takeStartedConfigAnswer(): Promise<ConfigAnswer> | null {
	const holder = globalThis as { __buildConfigAnswer?: Promise<ConfigAnswer> }
	const answer = holder.__buildConfigAnswer ?? null
	delete holder.__buildConfigAnswer
	return answer
}

/**
 * The address of this page's `/config.json`. It names the build the page is of
 * (`<meta name="app-build">`, which `scripts/build.ts` writes into the fan
 * app's `index.html`), so the copy the service worker kept for another build
 * never answers it: on the first start after a release, the worker in control
 * is still the previous release's. `public/config-prefetch.js` asks for the
 * same address.
 */
function configAddress(): string {
	const build = globalThis.document?.querySelector<HTMLMetaElement>(
		'meta[name="app-build"]',
	)?.content
	return build
		? `/config.json?build=${encodeURIComponent(build)}`
		: '/config.json'
}

async function requestConfig(): Promise<ConfigAnswer> {
	const res = await fetch(configAddress(), {
		cache: 'no-store',
		signal: AbortSignal.timeout(CONFIG_FETCH_TIMEOUT_MS),
	})
	return {
		ok: res.ok,
		status: res.status,
		statusText: res.statusText,
		body: await res.text(),
	}
}

async function doLoadAppConfig(
	options?: LoadAppConfigOptions,
): Promise<AppConfig> {
	let answer: ConfigAnswer
	try {
		answer = await (takeStartedConfigAnswer() ?? requestConfig())
	} catch (err) {
		throw configReadError(err, 'fetch')
	}
	if (!answer.ok) {
		throw new StartupError(
			`config.json fetch failed: HTTP ${answer.status} ${answer.statusText}`,
			`config.json: HTTP ${answer.status}`,
		)
	}
	let parsed: unknown
	try {
		parsed = JSON.parse(answer.body)
	} catch (err) {
		throw configReadError(err, 'parse')
	}
	const config = withPreviewApi(validateAppConfig(parsed, options))
	// Opt-in only: the local override is attempted solely when a developer has
	// set `VITE_DEV_API_TARGET` in a gitignored `.env.local` (the local-backend
	// signal). This keeps the extra fetch out of every normal dev/CI bootstrap.
	const final =
		import.meta.env.DEV && import.meta.env.VITE_DEV_API_TARGET
			? await applyLocalOverride(config)
			: config
	_config = final
	return final
}

/**
 * Points the config at the preview API when the page was loaded from the
 * preview host, so a new web app is checked together with the new API. Any
 * other host keeps `apiBaseUrl` from `/config.json`.
 */
function withPreviewApi(config: AppConfig): AppConfig {
	if (typeof window === 'undefined') return config
	if (window.location.hostname !== PREVIEW_HOST) return config
	return { ...config, apiBaseUrl: PREVIEW_API_BASE_URL }
}

/**
 * Dev-only: merge an optional gitignored `/config.local.json` over the bundled
 * config so a developer can point the app at a local backend without editing
 * the tracked `config.json`. The typical override is `{ "apiBaseUrl": "/" }`,
 * which routes RPC calls same-origin through the Vite dev proxy (see
 * `VITE_DEV_API_TARGET` in `vite.config.ts`). A missing file is ignored.
 * Only reached when `VITE_DEV_API_TARGET` is set, and dead-code-eliminated
 * from production builds.
 */
async function applyLocalOverride(config: AppConfig): Promise<AppConfig> {
	let res: Response
	try {
		res = await fetch('/config.local.json', {
			cache: 'no-store',
			signal: AbortSignal.timeout(CONFIG_FETCH_TIMEOUT_MS),
		})
	} catch {
		return config
	}
	if (!res.ok) return config
	let override: unknown
	try {
		override = await res.json()
	} catch {
		return config
	}
	if (
		override === null ||
		typeof override !== 'object' ||
		Array.isArray(override)
	) {
		return config
	}
	const o = override as Record<string, unknown>
	// Only scalar endpoint/identity fields are overridable for local dev.
	const overrides: Record<string, string> = {}
	for (const key of ['apiBaseUrl', 'environment', 'zitadelIssuer'] as const) {
		const v = o[key]
		if (typeof v === 'string') overrides[key] = v
	}
	return { ...config, ...overrides } as AppConfig
}

/**
 * Returns the cached config. Throws if {@link loadAppConfig} has not yet
 * resolved. Used by module-scoped code in lazy route chunks that evaluate
 * after bootstrap completes (e.g., {@link ../constants/preview-artists}).
 */
export function getAppConfig(): AppConfig {
	if (!_config) {
		throw new Error(
			'Runtime config not loaded — loadAppConfig() must resolve before getAppConfig() is called. Check bootstrap order in main.ts.',
		)
	}
	return _config
}

/**
 * Refuses to proceed if the page is served from a well-known environment
 * hostname whose expected environment disagrees with `config.environment`.
 * Catches the failure mode where a non-dev pod accidentally serves the
 * image's bundled dev fallback config instead of the mounted ConfigMap.
 */
export function validateEnvironmentMatchesHost(config: AppConfig): void {
	if (typeof window === 'undefined') return
	const host = window.location.hostname
	const expected = KNOWN_HOSTS[host]
	if (expected !== undefined && config.environment !== expected) {
		throw new StartupError(
			`Config environment mismatch: host '${host}' expects environment '${expected}', but config.json says '${config.environment}'. Likely a misconfigured ConfigMap mount.`,
			'config.json: field environment',
		)
	}
}

function validateAppConfig(
	parsed: unknown,
	options?: LoadAppConfigOptions,
): AppConfig {
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new StartupError(
			'config.json: top-level value must be a JSON object',
			'config.json: not a JSON object',
		)
	}
	const o = parsed as Record<string, unknown>

	const env = requireString(o, 'environment')
	if (!(VALID_ENVIRONMENTS as readonly string[]).includes(env)) {
		throw new StartupError(
			`config.json: environment must be one of ${VALID_ENVIRONMENTS.join('|')}, got '${env}'`,
			'config.json: field environment',
		)
	}

	const logLevel = requireString(o, 'logLevel')
	if (!(VALID_LOG_LEVELS as readonly string[]).includes(logLevel)) {
		throw new StartupError(
			`config.json: logLevel must be one of ${VALID_LOG_LEVELS.join('|')}, got '${logLevel}'`,
			'config.json: field logLevel',
		)
	}

	const previewArtistIds = requireStringArray(o, 'previewArtistIds')
	const previewArtistNames = requireStringArray(o, 'previewArtistNames')
	if (previewArtistIds.length !== previewArtistNames.length) {
		throw new StartupError(
			`config.json: previewArtistIds (${previewArtistIds.length}) and previewArtistNames (${previewArtistNames.length}) length mismatch`,
			'config.json: field previewArtistIds',
		)
	}

	// posthogApiHost / posthogProjectKey are optional and absent from
	// every existing ConfigMap until cloud-provisioning's follow-up PR
	// lands. `readOptionalString` returns undefined (not '') for missing
	// keys so AnalyticsService can distinguish "not yet configured" from
	// "explicitly disabled".
	const posthogApiHost = readOptionalString(o, 'posthogApiHost')
	const posthogProjectKey = readOptionalString(o, 'posthogProjectKey')

	// Optional internal-traffic allowlist. Absent from every existing
	// ConfigMap until ops populates it per-environment; a missing field
	// defaults to an empty array so no user is ever tagged (strict no-op).
	const internalTrafficUserIds = readOptionalStringArray(
		o,
		'internalTrafficUserIds',
	)

	// Optional: present only in the admin console's ConfigMap. Absent from the
	// consumer ConfigMap, so admin clients fall back to apiBaseUrl until the
	// cutover sets it.
	const adminApiBaseUrl = readOptionalString(o, 'adminApiBaseUrl')

	// Optional: written by the prod pin-bump workflow; absent during the
	// rollout window between a GH Release and the cloud-provisioning PR merge.
	const releaseVersion = readOptionalString(o, 'releaseVersion')

	// Optional default RPC deadline. Unlike the other optional fields, a malformed
	// value MUST NOT fail bootstrap — it falls back to the built-in 10s default so
	// a config typo can never leave the SPA unable to start (see spec scenario
	// "Configuration supplies an invalid timeout value").
	const rpcTimeoutMs = readOptionalPositiveNumber(
		o,
		'rpcTimeoutMs',
		DEFAULT_RPC_TIMEOUT_MS,
	)

	// Optional publishable Stripe key for the lottery card-authorization flow.
	// Absent from every ConfigMap until ops enables lottery for an environment;
	// a missing key is a strict no-op (the apply flow reports "payment
	// unavailable" rather than crashing).
	const stripePublishableKey = readOptionalString(o, 'stripePublishableKey')

	// `zitadelOrgId` is required by default (consumer SPA + admin console pin a
	// fixed org). The organizer console passes `requireOrgId: false` — it omits
	// a fixed org id and pins the Organization per session by org-pinned entry. When
	// not required, a present value is still validated as a string.
	const requireOrgId = options?.requireOrgId ?? true
	const zitadelOrgId = requireOrgId
		? requireString(o, 'zitadelOrgId')
		: readOptionalString(o, 'zitadelOrgId')

	// The reception app's origin, where the organizer console points reception
	// links. Required only by the organizer console; when present it must be an
	// absolute http(s) URL, kept without a trailing slash.
	const receptionBaseUrl = options?.requireReceptionBaseUrl
		? requireString(o, 'receptionBaseUrl')
		: readOptionalString(o, 'receptionBaseUrl')
	if (receptionBaseUrl !== undefined) validateBaseUrl(receptionBaseUrl)

	return {
		environment: env as AppConfig['environment'],
		apiBaseUrl: requireString(o, 'apiBaseUrl'),
		...(adminApiBaseUrl !== undefined ? { adminApiBaseUrl } : {}),
		...(receptionBaseUrl !== undefined
			? { receptionBaseUrl: receptionBaseUrl.replace(/\/+$/, '') }
			: {}),
		zitadelIssuer: requireString(o, 'zitadelIssuer'),
		zitadelClientId: requireString(o, 'zitadelClientId'),
		...(zitadelOrgId !== undefined ? { zitadelOrgId } : {}),
		vapidPublicKey: requireString(o, 'vapidPublicKey'),
		...(stripePublishableKey !== undefined ? { stripePublishableKey } : {}),
		previewArtistIds,
		previewArtistNames,
		logLevel: logLevel as AppConfig['logLevel'],
		...(posthogApiHost !== undefined ? { posthogApiHost } : {}),
		...(posthogProjectKey !== undefined ? { posthogProjectKey } : {}),
		internalTrafficUserIds,
		...(releaseVersion !== undefined ? { releaseVersion } : {}),
		rpcTimeoutMs,
	}
}

/**
 * Reads an optional positive-number field, returning `fallback` when the value
 * is absent, null, or not a positive finite number (zero, negative, `NaN`,
 * `Infinity`, or non-numeric all fall back). Unlike the string readers, this
 * **never throws** — a malformed numeric knob (e.g. a config typo) must degrade
 * to its default rather than break bootstrap. Companion to
 * {@link readOptionalString} / {@link readOptionalStringArray} for the numeric
 * config surface (currently `rpcTimeoutMs`).
 */
function readOptionalPositiveNumber(
	o: Record<string, unknown>,
	key: string,
	fallback: number,
): number {
	const v = o[key]
	return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback
}

/** Rejects a value that is not an absolute http(s) URL. */
function validateBaseUrl(value: string): void {
	let url: URL
	try {
		url = new URL(value)
	} catch {
		throw new StartupError(
			`config.json: receptionBaseUrl must be an absolute URL, got '${value}'`,
			'config.json: field receptionBaseUrl',
		)
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new StartupError(
			`config.json: receptionBaseUrl must be an http(s) URL, got '${value}'`,
			'config.json: field receptionBaseUrl',
		)
	}
}

function requireString(o: Record<string, unknown>, key: string): string {
	const v = o[key]
	if (typeof v !== 'string' || v.length === 0) {
		throw new StartupError(
			`config.json missing or empty required field: ${key}`,
			`config.json: field ${key}`,
		)
	}
	return v
}

/**
 * Returns `undefined` when the key is absent or null; rejects
 * non-string values loudly so a malformed ConfigMap surfaces during
 * boot rather than at first analytics call. Empty string is preserved
 * as-is — AnalyticsService treats `''` and `undefined` identically for
 * the nil-config gate, but keeping the distinction here lets a future
 * inspector tell "the key is set to empty deliberately" from "the key
 * was forgotten" in the wild config dump.
 */
function readOptionalString(
	o: Record<string, unknown>,
	key: string,
): string | undefined {
	const v = o[key]
	if (v === undefined || v === null) return undefined
	if (typeof v !== 'string') {
		throw new StartupError(
			`config.json field '${key}' must be a string`,
			`config.json: field ${key}`,
		)
	}
	return v
}

function requireStringArray(
	o: Record<string, unknown>,
	key: string,
): readonly string[] {
	const v = o[key]
	if (!Array.isArray(v)) {
		throw new StartupError(
			`config.json field '${key}' must be an array`,
			`config.json: field ${key}`,
		)
	}
	for (const item of v) {
		if (typeof item !== 'string') {
			throw new StartupError(
				`config.json field '${key}' contains a non-string element`,
				`config.json: field ${key}`,
			)
		}
	}
	return v as string[]
}

/**
 * Returns the array when present, or an empty array when the key is absent
 * or null. Rejects a present-but-non-array value, and any non-string element,
 * loudly so a malformed ConfigMap surfaces during boot. A missing field is a
 * deliberate no-op default — never a crash — which is the required behaviour
 * for the optional `internalTrafficUserIds` allowlist.
 */
function readOptionalStringArray(
	o: Record<string, unknown>,
	key: string,
): readonly string[] {
	const v = o[key]
	if (v === undefined || v === null) return []
	if (!Array.isArray(v)) {
		throw new StartupError(
			`config.json field '${key}' must be an array`,
			`config.json: field ${key}`,
		)
	}
	for (const item of v) {
		if (typeof item !== 'string') {
			throw new StartupError(
				`config.json field '${key}' contains a non-string element`,
				`config.json: field ${key}`,
			)
		}
	}
	return v as string[]
}

/**
 * Test-only: clears the cached config so each unit test starts fresh.
 * @internal Not part of the public API; the `__` prefix and this tag
 *   discourage import from production code. Follow-up: migrate to a
 *   Vitest `vi.mock`-based reset pattern to remove from the prod bundle.
 */
export function __resetAppConfigForTests(): void {
	_config = null
	_inflight = null
}
