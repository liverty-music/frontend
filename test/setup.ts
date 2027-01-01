import { configureTaskQueue } from '@aurelia/runtime'
import { afterEach, beforeAll, vi } from 'vitest'

// Vitest's `environment: 'jsdom'` (vitest.config.ts) provides window, document,
// navigator, etc. We only need to initialize Aurelia's platform bridge.
//
// Files annotated with `// @vitest-environment node` skip jsdom entirely —
// guard BrowserPlatform setup so it only runs when window exists.
// Aurelia's task queue hands what is left to a `setTimeout` once a run takes
// longer than its flush budget (8 ms). On a loaded machine that happens inside
// a test with a faked `setTimeout`: the timer never fires, the queue never
// runs again, and every later test of the file times out. Tests never yield.
configureTaskQueue({ flushBudget: Number.MAX_SAFE_INTEGER })

// `vi.waitFor` gives up after 1 s unless told otherwise. Specs wait on real
// dynamic imports (a lazy route, the Tier view's chunk, posthog), whose first
// load is a cold transform that takes seconds on a loaded machine: a 1 s wait
// failed `my-artists-route.spec.ts` once (the chunk had not arrived), and would
// fail in CI the same way. Wait for the thing itself, with a failure deadline;
// a call that names its own timeout keeps it.
const waitFor = vi.waitFor.bind(vi)
vi.waitFor = ((callback, options) =>
	waitFor(
		callback,
		typeof options === 'number'
			? options
			: { ...options, timeout: options?.timeout ?? 20_000 },
	)) as typeof vi.waitFor

const hasDOM = typeof window !== 'undefined'

// jsdom has no Web Locks. Run the holders of a lock one after another, as a
// browser does.
if (hasDOM && !navigator.locks) {
	const tails = new Map<string, Promise<unknown>>()
	Object.defineProperty(navigator, 'locks', {
		configurable: true,
		value: {
			request: <T>(name: string, hold: () => Promise<T>): Promise<T> => {
				const held = (tails.get(name) ?? Promise.resolve()).then(hold)
				tails.set(
					name,
					held.catch(() => {}),
				)
				return held
			},
		},
	})
}

if (hasDOM) {
	// Node.js 25+ installs a non-functional experimental-webstorage `localStorage`
	// stub that shadows jsdom's working Web Storage on BOTH `globalThis` and
	// `window` (bare `localStorage.clear()` throws "is not a function"). The
	// pre-Vitest-4 fix was `execArgv: ['--no-experimental-webstorage']`, but
	// Vitest 4 no longer forwards that flag to forked workers, so install a
	// spec-compliant in-memory Web Storage over the broken stub instead.
	// See: https://github.com/vitest-dev/vitest/issues/8757
	class MemoryStorage implements Storage {
		#store = new Map<string, string>()
		get length(): number {
			return this.#store.size
		}
		clear(): void {
			this.#store.clear()
		}
		getItem(key: string): string | null {
			return this.#store.has(key) ? (this.#store.get(key) as string) : null
		}
		key(index: number): string | null {
			return Array.from(this.#store.keys())[index] ?? null
		}
		removeItem(key: string): void {
			this.#store.delete(key)
		}
		setItem(key: string, value: string): void {
			this.#store.set(String(key), String(value))
		}
	}
	// Expose the class as the global `Storage` so `vi.spyOn(Storage.prototype,
	// 'setItem')` in tests intercepts the same methods the instances below use.
	Object.defineProperty(globalThis, 'Storage', {
		value: MemoryStorage,
		configurable: true,
		writable: true,
	})
	Object.defineProperty(window, 'Storage', {
		value: MemoryStorage,
		configurable: true,
		writable: true,
	})
	for (const name of ['localStorage', 'sessionStorage'] as const) {
		const storage = new MemoryStorage()
		Object.defineProperty(globalThis, name, {
			value: storage,
			configurable: true,
			writable: true,
		})
		Object.defineProperty(window, name, {
			value: storage,
			configurable: true,
			writable: true,
		})
	}

	// jsdom does not implement `window.matchMedia`; provide a non-matching stub
	// so components that query media features (e.g. prefers-reduced-motion) and
	// tests that `vi.spyOn(window, 'matchMedia')` have a function to work with.
	if (typeof window.matchMedia !== 'function') {
		Object.defineProperty(window, 'matchMedia', {
			configurable: true,
			writable: true,
			value: (query: string): MediaQueryList =>
				({
					matches: false,
					media: query,
					onchange: null,
					addListener: () => {},
					removeListener: () => {},
					addEventListener: () => {},
					removeEventListener: () => {},
					dispatchEvent: () => false,
				}) as unknown as MediaQueryList,
		})
	}

	// jsdom does not implement `ResizeObserver`; provide an inert stub (it never
	// reports) so components that follow their own size can attach. A test that
	// needs a size change replaces it with its own.
	if (typeof globalThis.ResizeObserver !== 'function') {
		globalThis.ResizeObserver = class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		} as unknown as typeof ResizeObserver
	}

	// jsdom does not implement `IntersectionObserver` either; the same inert
	// stub (it never reports). A test that needs a report replaces it.
	if (typeof globalThis.IntersectionObserver !== 'function') {
		globalThis.IntersectionObserver = class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
			takeRecords(): IntersectionObserverEntry[] {
				return []
			}
		} as unknown as typeof IntersectionObserver
	}

	// jsdom has no View Transitions. The app calls `startViewTransition`
	// without a feature check (it is Baseline), so give it one that runs the
	// update at once and reports the transition as done. A test that needs
	// the transition's timing replaces it with its own.
	if (typeof document.startViewTransition !== 'function') {
		Object.defineProperty(document, 'startViewTransition', {
			configurable: true,
			writable: true,
			value: (
				update?: ViewTransitionUpdateCallback | StartViewTransitionOptions,
			): ViewTransition => {
				const callback = typeof update === 'function' ? update : update?.update
				const updateCallbackDone = Promise.resolve(callback?.()).then(
					() => undefined,
				)
				return {
					updateCallbackDone,
					ready: updateCallbackDone,
					finished: updateCallbackDone,
					skipTransition: () => {},
					types: new Set<string>(),
				} as unknown as ViewTransition
			},
		})
	}

	const { Platform } = await import('@aurelia/platform')
	const { BrowserPlatform } = await import('@aurelia/platform-browser')
	const { onFixtureCreated, setPlatform } = await import('@aurelia/testing')

	const fixtures: {
		stop?: (dispose?: boolean) => unknown
		tearDown?: () => unknown
	}[] = []

	// Aurelia's platform copies `setTimeout` and the other timer functions when it
	// is made and keeps the copies for the whole file. A spec that installs fake
	// timers per test (`vi.useFakeTimers()` in `beforeEach`) would leave the
	// task queue, which asks the platform for its timers, holding a clock that no
	// longer runs: a task waiting on a timer (the queue yields to one when a
	// flush runs long, as it does on a loaded machine) never runs and
	// `tasksSettled()` never returns. These timers look up the current global
	// one on every call, so they follow whichever clock is installed.
	const currentTimers = {
		setTimeout: ((...args: Parameters<typeof setTimeout>) =>
			globalThis.setTimeout(...args)) as typeof setTimeout &
			typeof window.setTimeout,
		clearTimeout: (...args: Parameters<typeof clearTimeout>) =>
			globalThis.clearTimeout(...args),
		setInterval: ((...args: Parameters<typeof setInterval>) =>
			globalThis.setInterval(...args)) as typeof setInterval &
			typeof window.setInterval,
		clearInterval: (...args: Parameters<typeof clearInterval>) =>
			globalThis.clearInterval(...args),
	}

	beforeAll(() => {
		const platform = new BrowserPlatform(
			window as unknown as Window & typeof globalThis,
			currentTimers,
		)
		setPlatform(platform)
		BrowserPlatform.set(globalThis, platform)
		// The runtime's task queue looks its platform up by `Platform`, not by
		// `BrowserPlatform`.
		Platform.set(globalThis, new Platform(globalThis, currentTimers))

		onFixtureCreated((fixture: any) => {
			fixtures.push(fixture)
		})
	})

	afterEach(async () => {
		await Promise.all(
			fixtures.map((f) => {
				const result = f.stop?.(true) ?? f.tearDown?.()
				return (result as any)?.catch?.(() => {}) ?? Promise.resolve()
			}),
		)
		fixtures.length = 0
	})
}
