/**
 * Measures the frames of Discovery's bubble field in a production build: a
 * guest's field of 50 artists, as it bleeds in, idle and after a tap on a
 * bubble, and how long the names take when the artists arrive.
 *
 *   bun run build
 *   node scripts/measure-discovery-frames.ts [options]
 *
 * Options:
 *   --dist <dir>       build to serve (default: dist)
 *   --build <name>=<dir>
 *                      a build to compare, in place of --dist; repeat it. Each
 *                      round runs every build once, in turn, in the same
 *                      browser, so the swings of the computer hit all of them
 *   --hide <name>=<selector>
 *                      do not display what the selector matches in that build;
 *                      it matches the page's document, not inside a shadow root
 *   --runs <n>         rounds, each run in a fresh browser context (default: 5)
 *   --cdp <url>        drive an already running Chrome over the DevTools
 *                      protocol (e.g. http://127.0.0.1:9222) instead of
 *                      launching Playwright's Chromium; see "Measuring
 *                      Discovery's frame rate" in README.md
 *   --throttle <n>     CPU throttling rate of the idle and tap scenes
 *                      (default: 4); the entrance and the names are measured
 *                      without throttling
 *   --dpr <n>          device pixel ratio of the emulated device (default: 2)
 *   --trace            also count layout, style and paint events while idle
 *   --stills <dir>     instead of measuring, draw still frames from fixed
 *                      inputs once the field is revealed (the field, a
 *                      half-revealed field, an absorbing bubble, and the field
 *                      drawn without sprites) and save them as .rgba and .png
 *                      in <dir>
 *   --compare <a> <b>  compare the still frames of two --stills directories
 *   --label <text>     name of the --dist build (default: the dir)
 *   --json <file>      append one JSON line per run to <file>
 *
 * Setup (the frame reference setup of the discovery spec): a 412 x 1,200 px
 * viewport, where the bubble field is tall enough to show 50 bubbles, the
 * network mocked (50 top artists, 30 similar artists per tap, analytics and
 * sign-in answered locally), `config.json` served with `logLevel: info` and an
 * analytics key as in production (the SDK and the session recorder start during
 * the entrance), and no service worker. The API answers 300 ms after the first
 * ghost is drawn, so that the ghosts bleed in and the artists arrive while
 * they do; the script stops when the first field was not that.
 *
 * Each round loads a build three times: without CPU throttling for the
 * entrance; without it for the names, the artists arriving once the ghosts
 * have settled; and at `--throttle` for the idle field and the tap.
 *
 * The very first load is reported apart, as "first load": a browser that was
 * just started has no audio service running and no shader compiled, and what
 * waits for either shows only there. It tells something only when Chrome was
 * started for this run, on a new profile.
 *
 * Before the runs the script stops when the computer is not fit to measure on:
 * it runs on battery (Chrome's Energy Saver lowers the refresh rate), or the
 * idle field of the first build, unthrottled, does not hold the median
 * interval the bound asks of the throttled one.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, extname, join, normalize, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
	type Browser,
	type BrowserContext,
	chromium,
	type Page,
} from '@playwright/test'

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		dist: { type: 'string', default: 'dist' },
		build: { type: 'string', multiple: true },
		hide: { type: 'string', multiple: true },
		runs: { type: 'string', default: '5' },
		cdp: { type: 'string' },
		throttle: { type: 'string', default: '4' },
		dpr: { type: 'string', default: '2' },
		trace: { type: 'boolean', default: false },
		stills: { type: 'string' },
		compare: { type: 'boolean', default: false },
		label: { type: 'string' },
		json: { type: 'string' },
	},
})

const RUNS = Number(args.runs)
const THROTTLE = Number(args.throttle)
const DPR = Number(args.dpr)
// Tall enough that the field shows 50 bubbles (the count follows its area).
const VIEWPORT = { width: 412, height: 1200 }
const IDLE_MS = 6000
// The first bubble field bleeds in over about 1.7 s (650 ms of starts plus
// 1,060 ms of entrance); the entrance window is a little longer.
const ENTRANCE_MS = 2200
const TAP_WINDOW_MS = 2500
// The bounds of "Physics-Based Bubble Animation", in ms and frames.
const IDLE_P50_BOUND = 17
const P95_BOUND = 34
const TAP_MAX_BOUND = 200
const TAP_OVER50_BOUND = 5
// "Fifty artists arrive at once", in ms.
const ALL_NAMES_BOUND = 600
// Never a real host: every request to it is answered by `mockNetwork`.
const ANALYTICS_HOST = 'https://analytics.invalid'
// The parts of PostHog's remote config that make the SDK do what it does in
// production: record the session.
const ANALYTICS_CONFIG = {
	analytics: { endpoint: '/i/v0/e/' },
	supportedCompression: ['gzip', 'gzip-js'],
	sessionRecording: {
		endpoint: '/s/',
		recorderVersion: 'v2',
		scriptConfig: { script: 'posthog-recorder' },
		consoleLogRecordingEnabled: true,
	},
	capturePerformance: { network_timing: true, web_vitals: false },
	surveys: false,
	heatmaps: false,
	hasFeatureFlags: false,
}
// The artists of a cold visit arrive about this long after the first ghost.
const ANSWER_AFTER_MS = 300

// -- Builds ----------------------------------------------------------------------

interface Build {
	name: string
	dir: string
	/** What is not displayed in this build. */
	hide?: string
}

/** `name=value`, split at the first `=`. */
function pair(option: string, text: string): [string, string] {
	const at = text.indexOf('=')
	if (at < 1 || at === text.length - 1)
		throw new Error(`${option} takes <name>=<value>, not "${text}"`)
	return [text.slice(0, at), text.slice(at + 1)]
}

/** The builds to measure: those of --build, else the one of --dist. */
function builds(): Build[] {
	const list: Build[] = (args.build ?? []).map((text) => {
		const [name, dir] = pair('--build', text)
		return { name, dir: resolve(dir) }
	})
	if (list.length === 0) {
		const dir = args.dist ?? 'dist'
		list.push({ name: args.label ?? dir, dir: resolve(dir) })
	}
	// The results are grouped by name.
	if (new Set(list.map((b) => b.name)).size !== list.length)
		throw new Error('Each --build needs a name of its own')
	for (const text of args.hide ?? []) {
		const [name, selector] = pair('--hide', text)
		const build = list.find((b) => b.name === name)
		if (!build) throw new Error(`--hide names no build: "${name}"`)
		build.hide = selector
	}
	return list
}

// -- Mocked data ---------------------------------------------------------------

// A list of names, one per line.
// prettier-ignore
const NAMES = [
	'YOASOBI', 'King Gnu', 'ヨルシカ', '米津玄師', 'あいみょん', 'Vaundy',
	'back number', 'RADWIMPS', 'Official髭男dism', 'Mrs. GREEN APPLE', 'Ado',
	'藤井 風', 'SEKAI NO OWARI', 'ずっと真夜中でいいのに。', 'Creepy Nuts', '優里',
	'Aimer', 'LiSA', 'ONE OK ROCK', '[Alexandros]', '緑黄色社会',
	'マカロニえんぴつ', 'sumika', 'SUPER BEAVER', 'Saucy Dog', 'クリープハイプ',
	'ELLEGARDEN', 'BUMP OF CHICKEN', 'ASIAN KUNG-FU GENERATION', 'サカナクション',
	'星野源', '宇多田ヒカル', 'Perfume', 'きゃりーぱみゅぱみゅ', 'Mr.Children',
	'yama', 'Eve', 'tuki.', 'imase', 'Tani Yuuki', 'Novelbright', 'WurtS',
	'Omoinotake', 'Number_i', 'BE:FIRST', 'NewJeans', 'Snow Man', 'Hump Back',
	'羊文学', 'カネコアヤノ',
]

let similarCalls = 0
// The requests with events the pages sent to analytics.
let analyticsBatches = 0

function artists(n: number, prefix: string): unknown {
	return {
		artists: Array.from({ length: n }, (_, i) => ({
			id: {
				value: `0190${prefix}000-0000-7000-8000-${String(i).padStart(12, '0')}`,
			},
			name: {
				value:
					prefix === 'a'
						? NAMES[i % NAMES.length]
						: `${NAMES[(i * 7) % NAMES.length]} ${prefix}${i}`,
			},
			mbid: { value: '' },
		})),
	}
}

// -- Static server -------------------------------------------------------------

const TYPES: Record<string, string> = {
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.html': 'text/html',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.woff2': 'font/woff2',
	'.webmanifest': 'application/manifest+json',
}

function serve(dir: string): Promise<Server> {
	const server = createServer(async (req, res) => {
		const path = new URL(req.url ?? '/', 'http://x').pathname
		// No service worker: every round loads the build from this server.
		if (path === '/sw.js') {
			res.writeHead(404)
			res.end()
			return
		}
		let file = join(dir, normalize(decodeURIComponent(path)))
		if (!file.startsWith(dir)) file = join(dir, 'index.html')
		try {
			if (!(await stat(file)).isFile()) throw new Error('not a file')
		} catch {
			file = join(dir, 'index.html')
		}
		if (file.endsWith('config.json')) {
			// Production serves `logLevel: info`; debug logging adds 80-200 ms
			// to a tap (design.md "Context").
			const config = JSON.parse(await readFile(file, 'utf8'))
			res.writeHead(200, { 'content-type': 'application/json' })
			res.end(
				JSON.stringify({
					...config,
					logLevel: 'info',
					posthogApiHost: ANALYTICS_HOST,
					posthogProjectKey: 'phc_measurement',
				}),
			)
			return
		}
		res.writeHead(200, {
			'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
		})
		res.end(await readFile(file))
	})
	return new Promise((ok) => server.listen(0, () => ok(server)))
}

// -- In-page probe -------------------------------------------------------------

interface Window_ {
	__probe: {
		start(): void
		stop(): Sample
	}
	/** The entrance window's sample, once its time is up. */
	__entrance?: Sample
	/** What the first field showed in the frame the entrance window opened. */
	__start?: { shown: number; bleedingGhosts: number }
	/** The frame in which the artists replaced the ghosts. */
	__arrivedAt?: number
	/** Each AudioContext the page created: when, and how long that took. */
	__audio: { at: number; ms: number }[]
}

interface Sample {
	intervals: number[]
	scripts: number[]
	loaf: number[]
	/** Long animation frames over 100 ms with their longest scripts. */
	longFrames: { duration: number; scripts: string[] }[]
	rects: number
}

/**
 * Runs after `probe`. From the `discovery:ghosts` mark (the first field is
 * drawn) it records the entrance window, `ms` long, into `window.__entrance`,
 * notes into `window.__start` what that first field showed, tells the script
 * that the ghosts are on screen, and notes into `window.__arrivedAt` the frame
 * in which the artists replaced them.
 */
function entranceProbe(ms: number): void {
	const w = window as unknown as Window &
		Window_ & { __ghostsDrawn(): Promise<void> }
	const mark = performance.mark.bind(performance)
	// The canvas's own fields, read by name: the bubbles it is showing.
	const bubbles = (): {
		artist: { isGhost?: boolean }
		entrance?: unknown
	}[] => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build's own canvas
		const host = document.querySelector('artist-bubbles') as any
		const vm = host.$au['au:resource:custom-element'].viewModel
		return vm.physicsReady ? vm.physics.getBubbles() : vm.placeholders
	}
	const watchForArtists = (t: number) => {
		if (bubbles().some((b) => !b.artist.isGhost)) w.__arrivedAt = t
		else requestAnimationFrame(watchForArtists)
	}
	let started = false
	performance.mark = (name, options) => {
		const result = mark(name, options)
		if (name === 'discovery:ghosts' && !started) {
			started = true
			const shown = bubbles()
			w.__start = {
				shown: shown.length,
				bleedingGhosts: shown.filter((b) => b.artist.isGhost && b.entrance)
					.length,
			}
			w.__probe.start()
			setTimeout(() => {
				w.__entrance = w.__probe.stop()
			}, ms)
			requestAnimationFrame(watchForArtists)
			void w.__ghostsDrawn()
		}
		return result
	}
}

/**
 * Runs before the app: wraps requestAnimationFrame to time each frame's
 * callbacks, records the intervals between frames, long animation frames and
 * getBoundingClientRect calls while recording, and times the creation of an
 * AudioContext, during which the browser draws no frame.
 */
function probe(): void {
	const w = window as unknown as Window & Window_
	try {
		localStorage.setItem('onboarding.helpSeen:discovery', '1')
	} catch {
		// An init script runs in every frame, and a frame without storage (about:blank) throws here.
	}
	let rec = false
	let intervals: number[] = []
	let scripts: number[] = []
	let loaf: number[] = []
	let longFrames: Sample['longFrames'] = []
	let rects = 0
	const raf = w.requestAnimationFrame.bind(w)
	let frameScript = 0
	let frameAt = -1
	w.requestAnimationFrame = (cb) =>
		raf((t) => {
			const a = performance.now()
			try {
				cb(t)
			} finally {
				if (frameAt !== t) {
					if (rec && frameAt >= 0) scripts.push(frameScript)
					frameAt = t
					frameScript = 0
				}
				frameScript += performance.now() - a
			}
		})
	// Playwright evaluates in the page as if the fan had touched it, and a page
	// that was touched plays the tutorial's notes. The fan measured here has not.
	Object.defineProperty(navigator, 'userActivation', {
		value: { hasBeenActive: false, isActive: false },
	})
	// PostHog takes an automated browser for a bot and drops every event, so the
	// work a fan's phone does for them would be missing.
	const agent = navigator.userAgent.replace('HeadlessChrome', 'Chrome')
	Object.defineProperties(navigator, {
		webdriver: { value: false },
		userAgent: { value: agent },
		userAgentData: { value: undefined },
	})
	w.__audio = []
	window.AudioContext = new Proxy(window.AudioContext, {
		construct(Target, args) {
			const at = performance.now()
			const context = new Target(...args)
			w.__audio.push({ at, ms: performance.now() - at })
			return context
		},
	})
	const rect = Element.prototype.getBoundingClientRect
	Element.prototype.getBoundingClientRect = function (this: Element) {
		if (rec) rects++
		return rect.call(this)
	}
	new PerformanceObserver((list) => {
		for (const e of list.getEntries()) {
			if (!rec) continue
			loaf.push(e.duration)
			if (e.duration < 100) continue
			const scripts = (
				(e as unknown as { scripts: PerformanceEntry[] }).scripts ?? []
			).map((s) => {
				const x = s as unknown as {
					duration: number
					invoker: string
					sourceFunctionName: string
					sourceURL: string
					forcedStyleAndLayoutDuration: number
				}
				return `${Math.round(x.duration)}ms ${x.invoker} ${x.sourceFunctionName}@${x.sourceURL.split('/').pop()} (layout ${Math.round(x.forcedStyleAndLayoutDuration)}ms)`
			})
			longFrames.push({ duration: Math.round(e.duration), scripts })
		}
	}).observe({ type: 'long-animation-frame' })
	let last = 0
	const tick = (t: number) => {
		if (rec && last) intervals.push(t - last)
		last = t
		raf(tick)
	}
	raf(tick)
	w.__probe = {
		start() {
			intervals = []
			scripts = []
			loaf = []
			longFrames = []
			rects = 0
			rec = true
		},
		stop() {
			rec = false
			return { intervals, scripts, loaf, longFrames, rects }
		},
	}
}

// -- Measurement ----------------------------------------------------------------

function quantile(values: number[], p: number): number | null {
	if (values.length === 0) return null
	const sorted = [...values].sort((a, b) => a - b)
	return round1(
		sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))],
	)
}

function round1(n: number): number {
	return Math.round(n * 10) / 10
}

function summarize(s: Sample) {
	const total = s.intervals.reduce((a, b) => a + b, 0)
	return {
		frames: s.intervals.length,
		fps: s.intervals.length ? round1(1000 / (total / s.intervals.length)) : 0,
		p50: quantile(s.intervals, 0.5),
		p95: quantile(s.intervals, 0.95),
		max: s.intervals.length ? Math.round(Math.max(...s.intervals)) : null,
		over50: s.intervals.filter((x) => x > 50).length,
		scriptP50: quantile(s.scripts, 0.5),
		scriptP95: quantile(s.scripts, 0.95),
		loaf: s.loaf.length,
		longFrames: s.longFrames,
		rectCalls: s.rects,
	}
}

/**
 * Mock the network. The API answers `answerAfter` ms after the first ghost is
 * drawn: answers that come at once reach the canvas before any ghost, and the
 * field then shows no entrance with arriving names.
 */
async function mockNetwork(
	context: BrowserContext,
	answerAfter: number,
): Promise<void> {
	let release = () => {}
	const answers = new Promise<void>((ok) => {
		release = ok
	})
	await context.exposeFunction('__ghostsDrawn', () => {
		setTimeout(release, answerAfter)
	})
	await context.route(/liverty_music\.rpc\./, async (route) => {
		await answers
		const url = route.request().url()
		let body: unknown = {}
		if (url.includes('ListTop')) body = artists(50, 'a')
		else if (url.includes('ListSimilar'))
			body = artists(30, `b${similarCalls++}`)
		return route.fulfill({
			contentType: 'application/json',
			body: JSON.stringify(body),
		})
	})
	await context.route(/auth\.[a-z.]*liverty-music\.app/, (route) => {
		const origin = new URL(route.request().url()).origin
		return route.fulfill({
			contentType: 'application/json',
			body: JSON.stringify({
				issuer: origin,
				authorization_endpoint: `${origin}/a`,
				token_endpoint: `${origin}/t`,
				userinfo_endpoint: `${origin}/u`,
				end_session_endpoint: `${origin}/e`,
				jwks_uri: `${origin}/k`,
			}),
		})
	})
	await context.route(/posthog\.com|fanart\.tv/, (route) =>
		route.fulfill({ contentType: 'application/json', body: '{}' }),
	)
	await context.route(`${ANALYTICS_HOST}/**`, (route) => {
		const { pathname } = new URL(route.request().url())
		if (pathname.endsWith('/e/')) analyticsBatches++
		const headers = { 'access-control-allow-origin': '*' }
		// A part of the SDK it loads by itself (`/static/<version>/<name>.js`).
		if (pathname.startsWith('/static/')) {
			return route.fulfill({
				headers,
				contentType: 'text/javascript',
				path: join('node_modules/posthog-js/dist', basename(pathname)),
			})
		}
		return route.fulfill({
			headers,
			contentType: 'application/json',
			body: JSON.stringify(
				pathname.endsWith('/config') ? ANALYTICS_CONFIG : { status: 1 },
			),
		})
	})
}

/** Count trace events by name while `during` runs. */
async function traceCounts(
	browser: Browser,
	page: Page,
	during: () => Promise<void>,
): Promise<Record<string, number>> {
	await browser.startTracing(page, {
		categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'],
	})
	const startedAt = Date.now()
	await during()
	const seconds = (Date.now() - startedAt) / 1000
	const buffer = await browser.stopTracing()
	const events = (
		JSON.parse(buffer.toString()) as {
			traceEvents: { name: string; ph: string; dur?: number }[]
		}
	).traceEvents
	const of = (name: string) =>
		events.filter((e) => e.name === name && (e.ph === 'X' || e.ph === 'B'))
	const per = (name: string) => round1(of(name).length / seconds)
	// Time spent in each kind of work, in ms per second of the window.
	const msPer = (name: string) =>
		round1(of(name).reduce((t, e) => t + (e.dur ?? 0), 0) / 1000 / seconds)
	return {
		layoutPerSec: per('Layout'),
		stylePerSec: per('UpdateLayoutTree'),
		paintPerSec: per('Paint'),
		layoutMsPerSec: msPer('Layout'),
		styleMsPerSec: msPer('UpdateLayoutTree'),
		paintMsPerSec: msPer('Paint'),
		prePaintMsPerSec: msPer('PrePaint'),
		commitMsPerSec: msPer('Commit'),
		layerizeMsPerSec: msPer('Layerize'),
		rasterMsPerSec: msPer('RasterTask'),
	}
}

/** The animations running now: how many, how many never end, and what they sit on. */
async function runningAnimations(page: Page) {
	return page.evaluate(() => {
		const all = document.getAnimations()
		const describe = (a: Animation) => {
			const effect = a.effect as KeyframeEffect | null
			const t = effect?.target as Element | null
			const timing = effect?.getComputedTiming()
			return {
				target: t
					? `${t.tagName.toLowerCase()}${t.className && typeof t.className === 'string' ? `.${t.className.trim().split(/\s+/).join('.')}` : ''}`
					: 'none',
				name: (a as CSSAnimation).animationName ?? '',
				infinite: timing?.iterations === Number.POSITIVE_INFINITY,
			}
		}
		const list = all.filter((a) => a.playState === 'running').map(describe)
		return {
			running: list.length,
			infinite: list.filter((x) => x.infinite).length,
			targets: [...new Set(list.map((x) => `${x.target} ${x.name}`))].slice(
				0,
				12,
			),
		}
	})
}

/** A build served on a local port. */
type Served = Build & { port: number }

/**
 * A new browser context with the build's field entered and at rest, its
 * artists arriving `answerAfter` ms after the first ghost.
 */
async function openField(
	browser: Browser,
	build: Served,
	throttle: number,
	answerAfter = ANSWER_AFTER_MS,
) {
	similarCalls = 0
	const context = await browser.newContext({
		viewport: VIEWPORT,
		deviceScaleFactor: DPR,
		isMobile: true,
		hasTouch: true,
		serviceWorkers: 'block',
		locale: 'ja-JP',
	})
	await mockNetwork(context, answerAfter)
	if (build.hide) {
		await context.addInitScript((selector) => {
			addEventListener('DOMContentLoaded', () => {
				const style = document.createElement('style')
				style.textContent = `${selector} { display: none !important }`
				document.head.append(style)
			})
		}, build.hide)
	}
	await context.addInitScript(probe)
	await context.addInitScript(entranceProbe, ENTRANCE_MS)
	const page = await context.newPage()
	const errors: string[] = []
	page.on('pageerror', (e) => errors.push(e.message))
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text())
	})
	const cdp = await context.newCDPSession(page)
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })

	await page.goto(`http://localhost:${build.port}/discovery`)
	await page.waitForFunction(
		() => (window as unknown as Window_).__start !== undefined,
		null,
		{ timeout: 90_000 },
	)
	const start = await page.evaluate(
		() => (window as unknown as Window_).__start,
	)
	if (!start || start.shown === 0 || start.bleedingGhosts !== start.shown) {
		throw new Error(
			`The field of ${build.name} did not start with ghosts bleeding in (${start?.bleedingGhosts} of ${start?.shown} bubbles): its artists were there first, so no entrance with arriving names would be measured.`,
		)
	}
	await page.waitForFunction(
		() => performance.getEntriesByName('discovery:all-names').length > 0,
		null,
		{ timeout: 90_000 },
	)
	const marks = await page.evaluate(() =>
		Object.fromEntries(
			['ghosts', 'first-name', 'all-names'].map((m) => [
				m,
				Math.round(
					performance.getEntriesByName(`discovery:${m}`)[0]?.startTime ?? -1,
				),
			]),
		),
	)
	await page.waitForFunction(
		() => (window as unknown as Window_).__entrance !== undefined,
		null,
		{ timeout: 30_000 },
	)
	const entrance = await page.evaluate(
		() => (window as unknown as Window_).__entrance as Sample,
	)
	const arrivedAt = await page.evaluate(
		() => (window as unknown as Window_).__arrivedAt ?? -1,
	)
	await page.waitForTimeout(1500)
	// A build that hides nothing would be compared with itself, so the effect is
	// read: a selector can match and its rule still be dropped (an unclosed
	// bracket), and no rule reaches into a shadow root.
	if (
		build.hide &&
		!(await page.evaluate((selector) => {
			const element = document.querySelector(selector)
			return element !== null && getComputedStyle(element).display === 'none'
		}, build.hide))
	) {
		throw new Error(`${build.name} hides nothing with ${build.hide}`)
	}
	// From the artists replacing the ghosts to the frame that shows the last of
	// their names.
	const allNamesMs =
		arrivedAt < 0 ? null : Math.round(marks['all-names'] - arrivedAt)
	return { context, page, errors, marks, entrance, allNamesMs }
}

/** The frames of an untouched field. */
async function idleWindow(page: Page): Promise<Sample> {
	await page.evaluate(() => (window as unknown as Window_).__probe.start())
	await page.waitForTimeout(IDLE_MS)
	return page.evaluate(() => (window as unknown as Window_).__probe.stop())
}

/** Stop the measurement on a computer whose numbers would judge nothing. */
async function checkComputer(browser: Browser, build: Served): Promise<void> {
	const { context, page } = await openField(browser, build, 1)
	const onBattery = await page.evaluate(async () => {
		const battery = await (
			navigator as Navigator & {
				getBattery(): Promise<{ charging: boolean }>
			}
		).getBattery()
		return !battery.charging
	})
	if (onBattery) {
		throw new Error(
			'The computer runs on battery: Chrome lowers the refresh rate to save energy. Connect mains power and run again.',
		)
	}
	const p50 = summarize(await idleWindow(page)).p50
	await context.close()
	if (p50 === null || p50 > IDLE_P50_BOUND) {
		throw new Error(
			`The idle field of ${build.name}, unthrottled, has a median frame interval of ${p50} ms, over ${IDLE_P50_BOUND} ms: the computer is too busy, Chrome saves energy, or it does not draw on the GPU. Numbers taken now would judge nothing.`,
		)
	}
}

/**
 * The entrance of the first page this Chrome loads: what a fan meets who opens
 * Discovery in a browser that has played no sound and drawn no canvas yet.
 */
async function firstLoad(browser: Browser, build: Served): Promise<void> {
	const { context, page, marks, entrance } = await openField(browser, build, 1)
	// The page creates it after the entrance, so it is waited for.
	const audio = await page
		.waitForFunction(
			() => {
				const created = (window as unknown as Window_).__audio
				return created.length > 0 && created
			},
			null,
			{ timeout: 5_000 },
		)
		.then((created) => created.jsonValue())
		.catch(() => [])
	// The SDK sends its first events a few seconds after it started.
	for (let i = 0; i < 20 && analyticsBatches === 0; i++) {
		await page.waitForTimeout(500)
	}
	await context.close()
	if (analyticsBatches === 0) {
		throw new Error(
			`${build.name} sent no analytics event, so its frames would miss the work analytics does in production.`,
		)
	}
	const { p95, max, longFrames } = summarize(entrance)
	const created = (audio || []).map(
		(a) =>
			`took ${Math.round(a.ms)} ms, ${Math.round(a.at - marks.ghosts)} ms after the first ghosts`,
	)
	console.log(
		`${build.name} first load  ENTRANCE p95 ${p95} max ${max} | AudioContext created: ${created.join(', ') || 'not within 5 s of the entrance'}`,
	)
	for (const frame of longFrames) {
		console.log(
			`  long frame ${frame.duration} ms: ${frame.scripts.join(' | ') || 'no script (the browser or its GPU process)'}`,
		)
	}
}

/**
 * The scenes judged without CPU throttling, each in a page of its own: the
 * entrance, with the artists arriving while the ghosts bleed in, and the
 * names, with the artists arriving at a field that has settled. A name cannot
 * show before its bubble, so only the second times the names alone.
 */
async function unthrottled(browser: Browser, build: Served) {
	const first = await openField(browser, build, 1)
	await first.context.close()
	const settled = await openField(browser, build, 1, ENTRANCE_MS)
	await settled.context.close()
	return {
		marks: first.marks,
		entrance: first.entrance,
		allNamesMs: settled.allNamesMs,
		errors: [...first.errors, ...settled.errors],
	}
}

async function round(browser: Browser, build: Served, n: number) {
	const full = args.stills ? undefined : await unthrottled(browser, build)
	const { context, page, errors } = await openField(browser, build, THROTTLE)
	if (args.stills) {
		await saveStills(page, args.stills)
		await context.close()
		return null
	}
	const { marks, entrance, allNamesMs } = full as NonNullable<typeof full>
	errors.push(...(full?.errors ?? []))

	let trace: Record<string, number> | undefined
	let animations: Awaited<ReturnType<typeof runningAnimations>> | undefined
	let idle: Sample
	if (args.trace) {
		let sample: Sample | undefined
		trace = await traceCounts(browser, page, async () => {
			sample = await idleWindow(page)
		})
		idle = sample as Sample
		animations = await runningAnimations(page)
	} else {
		idle = await idleWindow(page)
	}

	const canvas = page.locator('artist-bubbles canvas')
	const box = await canvas.boundingBox()
	if (!box) throw new Error('no canvas')
	await page.evaluate(() => (window as unknown as Window_).__probe.start())
	await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.3)
	await page.waitForTimeout(TAP_WINDOW_MS)
	const tap = await page.evaluate(() =>
		(window as unknown as Window_).__probe.stop(),
	)
	const gpu = await page.evaluate(() => {
		try {
			const gl = document.createElement('canvas').getContext('webgl')
			const ext = gl?.getExtension('WEBGL_debug_renderer_info')
			return ext ? String(gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''
		} catch {
			return ''
		}
	})
	await context.close()
	return {
		label: build.name,
		round: n + 1,
		marks,
		entrance: summarize(entrance),
		allNamesMs,
		idle: summarize(idle),
		tap: summarize(tap),
		...(trace ? { trace, animations } : {}),
		errors,
		gpu,
	}
}

// -- Still frames ---------------------------------------------------------------

const STILLS = ['field', 'reveal', 'absorption', 'direct'] as const

/**
 * Draw still frames from fixed inputs with the build's own canvas code: the
 * loop paused, the orb layers and tap effects hidden, the field's bubbles
 * sorted by name and placed on a grid with fixed radii. Works on builds before
 * and after the sprites, which share these field names. The `direct` frame
 * shows what a build draws without sprites: bodies only, since a name is only
 * ever pasted from its sprite.
 */
async function saveStills(page: Page, dir: string): Promise<void> {
	mkdirSync(dir, { recursive: true })
	const draw = (step: (typeof STILLS)[number]) =>
		page.evaluate(async (step) => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build's own canvas fields, read by name
			type Vm = Record<string, any>
			const host = document.querySelector('artist-bubbles') as Element & {
				$au: Record<string, { viewModel: Vm }>
			}
			const vm = host.$au['au:resource:custom-element'].viewModel
			const canvas = host.shadowRoot?.querySelector(
				'canvas',
			) as HTMLCanvasElement
			const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
			const bubbles = (vm.physics.getBubbles() as Vm[])
				.filter((b) => !b.isFadingOut && !b.artist.isGhost)
				.sort((a, b) => (a.artist.name < b.artist.name ? -1 : 1))
				.slice(0, 20)
			if (step === 'field') {
				vm.pause()
				for (const k of [
					'renderGroundGlow',
					'renderLightRays',
					'render',
					'renderOrbitals',
					'renderShockwaves',
					'renderStrobeFlash',
				]) {
					vm.orbRenderer[k] = () => {}
				}
				vm.tapEffects.render = () => {}
				// Finish the measured tap's absorption and burst.
				vm.absorptionAnimator.update(60_000)
				vm.focusedBubbleIndex = -1
				for (const b of vm.physics.getBubbles() as Vm[]) b.opacity = 0
				bubbles.forEach((b, i) => {
					b.radius = 30 + ((i * 7) % 15)
					b.body.position.x = 50 + (i % 4) * 100
					b.body.position.y = 60 + Math.floor(i / 4) * 100
					b.scale = 1
					b.opacity = 1
				})
			}
			if (step === 'reveal') for (const b of bubbles) b.opacity = 0.8
			if (step === 'absorption') {
				for (const b of bubbles) b.opacity = 0
				const b = bubbles[0]
				vm.absorptionAnimator.startAbsorption(
					'still',
					b.artist.name,
					200,
					300,
					200,
					820,
					b.radius,
					200,
					null,
				)
				vm.absorptionAnimator.update(250)
			}
			if (step === 'direct') {
				vm.absorptionAnimator.update(10_000)
				for (const b of bubbles) b.opacity = 1
				// Without sprites the canvas draws every body itself.
				vm.sprites?.clear()
				vm.sprites?.stop()
			}
			// A first frame asks for the sprites of the new radii; draw again
			// once they are painted.
			vm.render()
			await wait(1500)
			if (step === 'direct') vm.sprites?.clear()
			// Past every name's fade-in: the paused loop does not move its clock.
			vm.lastTime = performance.now() + 1000
			vm.render()
			const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
			const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
			let bin = ''
			for (let i = 0; i < data.length; i += 0x8000) {
				bin += String.fromCharCode(...data.subarray(i, i + 0x8000))
			}
			return {
				width: canvas.width,
				height: canvas.height,
				rgba: btoa(bin),
				png: canvas.toDataURL('image/png'),
			}
		}, step)
	for (const step of STILLS) {
		const f = await draw(step)
		writeFileSync(
			join(dir, `${step}.rgba`),
			Buffer.concat([
				Buffer.from(new Uint32Array([f.width, f.height]).buffer),
				Buffer.from(f.rgba, 'base64'),
			]),
		)
		writeFileSync(
			join(dir, `${step}.png`),
			Buffer.from(f.png.replace(/^data:image\/png;base64,/, ''), 'base64'),
		)
	}
}

/** Per still frame: how far two builds' pixels are apart. */
function compareStills(a: string, b: string): void {
	const load = (dir: string, step: string) => {
		const buf = readFileSync(join(dir, `${step}.rgba`))
		return {
			width: buf.readUInt32LE(0),
			height: buf.readUInt32LE(4),
			px: buf.subarray(8),
		}
	}
	for (const step of STILLS) {
		const x = load(a, step)
		const y = load(b, step)
		if (x.width !== y.width || x.height !== y.height) {
			console.log(`${step}: sizes differ`)
			continue
		}
		let sum = 0
		let max = 0
		let over8 = 0
		let over32 = 0
		const n = x.px.length / 4
		for (let i = 0; i < x.px.length; i += 4) {
			let e = 0
			for (let c = 0; c < 4; c++)
				e = Math.max(e, Math.abs(x.px[i + c] - y.px[i + c]))
			sum += e
			if (e > max) max = e
			if (e > 8) over8++
			if (e > 32) over32++
		}
		console.log(
			`${step.padEnd(10)} mean ${(sum / n).toFixed(3)}/255  max ${max}  pixels > 8: ${((over8 / n) * 100).toFixed(3)}%  > 32: ${((over32 / n) * 100).toFixed(3)}%`,
		)
	}
}

function median(values: (number | null)[]): number | null {
	const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b)
	if (v.length === 0) return null
	const mid = Math.floor(v.length / 2)
	return v.length % 2 ? v[mid] : round1((v[mid - 1] + v[mid]) / 2)
}

type Result = NonNullable<Awaited<ReturnType<typeof round>>>

/** The medians of each build's runs, one column per build. */
function printMedians(measured: Served[], results: Result[]): void {
	const rows: [string, (r: Result) => number | null | undefined][] = [
		[`idle  median interval ms (bound ${IDLE_P50_BOUND})`, (r) => r.idle.p50],
		[`idle  p95 interval ms (bound ${P95_BOUND})`, (r) => r.idle.p95],
		['idle  fps', (r) => r.idle.fps],
		['idle  script per frame ms', (r) => r.idle.scriptP50],
		[`tap   longest frame ms (bound ${TAP_MAX_BOUND})`, (r) => r.tap.max],
		[`tap   frames > 50 ms (bound ${TAP_OVER50_BOUND})`, (r) => r.tap.over50],
		['tap   fps', (r) => r.tap.fps],
		['entrance  median interval ms', (r) => r.entrance.p50],
		[`entrance  p95 interval ms (bound ${P95_BOUND})`, (r) => r.entrance.p95],
		['entrance  longest frame ms', (r) => r.entrance.max],
		['entrance  fps', (r) => r.entrance.fps],
		[
			`names  all shown after ms (bound ${ALL_NAMES_BOUND})`,
			(r) => r.allNamesMs,
		],
	]
	if (args.trace) {
		rows.push(
			['idle  layout per second', (r) => r.trace?.layoutPerSec],
			['idle  style per second', (r) => r.trace?.stylePerSec],
			['idle  paint per second', (r) => r.trace?.paintPerSec],
		)
	}
	const width = Math.max(10, ...measured.map((b) => b.name.length + 2))
	const column = (text: string) => text.padStart(width)
	console.log(
		`\nMedians over ${RUNS} runs (GPU: ${results[0]?.gpu || 'unknown'})`,
	)
	console.log(''.padEnd(40) + measured.map((b) => column(b.name)).join(''))
	for (const [title, pick] of rows) {
		const cells = measured.map((b) =>
			column(
				String(
					median(
						results
							.filter((r) => r.label === b.name)
							.map((r) => pick(r) ?? null),
					),
				),
			),
		)
		console.log(title.padEnd(40) + cells.join(''))
	}
}

async function main(): Promise<void> {
	if (args.compare) {
		const [a, b] = positionals
		if (!a || !b) throw new Error('--compare needs two --stills directories')
		compareStills(a, b)
		return
	}
	const list = builds()
	if (args.stills && list.length > 1) {
		throw new Error('--stills draws one build; give it with --dist')
	}
	for (const { dir } of list) {
		await stat(join(dir, 'index.html')).catch(() => {
			throw new Error(`No build at ${dir}; run bun run build first`)
		})
	}
	const servers: Server[] = []
	const measured: Served[] = []
	for (const build of list) {
		const server = await serve(build.dir)
		servers.push(server)
		measured.push({ ...build, port: (server.address() as AddressInfo).port })
	}
	const browser = args.cdp
		? await chromium.connectOverCDP(args.cdp)
		: await chromium.launch()
	const results: Result[] = []
	try {
		if (!args.stills) {
			await firstLoad(browser, measured[0])
			await checkComputer(browser, measured[0])
		}
		for (let n = 0; n < RUNS; n++) {
			for (const build of measured) {
				const r = await round(browser, build, n)
				if (!r) {
					console.log(`${build.name}: still frames saved in ${args.stills}`)
					return
				}
				results.push(r)
				if (args.json) appendFileSync(args.json, `${JSON.stringify(r)}\n`)
				const { idle, tap, entrance } = r
				console.log(
					`${r.label} #${r.round}  first-name ${r.marks['first-name']} ms | NAMES all after ${r.allNamesMs} ms | ENTRANCE p50 ${entrance.p50} p95 ${entrance.p95} max ${entrance.max} fps ${entrance.fps} | IDLE p50 ${idle.p50} p95 ${idle.p95} fps ${idle.fps} script p50 ${idle.scriptP50} rects ${idle.rectCalls} | TAP max ${tap.max} >50ms ${tap.over50} fps ${tap.fps} script p95 ${tap.scriptP95}${r.trace ? ` | idle layout/s ${r.trace.layoutPerSec} (${r.trace.layoutMsPerSec} ms) style/s ${r.trace.stylePerSec} (${r.trace.styleMsPerSec} ms) paint/s ${r.trace.paintPerSec} (${r.trace.paintMsPerSec} ms) prepaint ${r.trace.prePaintMsPerSec} ms commit ${r.trace.commitMsPerSec} ms layerize ${r.trace.layerizeMsPerSec} ms raster ${r.trace.rasterMsPerSec} ms | animations ${r.animations?.running} running ${r.animations?.infinite} infinite [${r.animations?.targets.join('; ')}]` : ''}${r.errors.length ? ` | ${r.errors.length} console errors` : ''}`,
				)
			}
		}
	} finally {
		if (!args.cdp) await browser.close()
		else await browser.close().catch(() => {})
		for (const server of servers) server.close()
	}
	printMedians(measured, results)
}

await main()
