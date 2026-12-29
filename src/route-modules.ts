import { NavigationStrategy } from '@aurelia/router'

import { reloadForMissingFiles } from '../shared/pwa/reload-for-missing-files'

/** A route component's module, as the router takes it from a navigation strategy. */
export type RouteModule = Awaited<
	Extract<
		ReturnType<ConstructorParameters<typeof NavigationStrategy>[0]>,
		Promise<unknown>
	>
>

/** Runs a callback when the main thread is idle, at the latest after a while. */
export type IdleScheduler = (callback: () => void) => void

const whenIdle: IdleScheduler = (callback) => {
	if (typeof requestIdleCallback === 'function') {
		requestIdleCallback(callback, { timeout: 5000 })
	} else {
		setTimeout(callback, 200)
	}
}

/**
 * Route components imported when they are first needed instead of when the
 * route table is built.
 *
 * A route whose `component` is an `import()` promise makes the router wait
 * for every such promise before its first navigation. Each screen's module was
 * then downloaded and evaluated before the first route could paint (frames of
 * 63-153 ms at 4x CPU throttling; design D10 of
 * `smooth-discovery-and-faster-start-up`), and one file that could not be
 * loaded stopped the app on every address. So no route of the shell has one.
 *
 * `lazyRoute` defers the import to the route's first navigation through a
 * navigation strategy, `onOpen` does the same for the shell's `fallback`, and
 * `prefetch` imports the deferred modules in the order they were declared, one
 * per idle moment (each when `ready` allows), once the first route is on
 * screen, so a later switch finds its module loaded.
 *
 * Aurelia's own on-demand routes, `component: () => import(...)`
 * (aurelia/aurelia#2556), were merged after 2.0.0-rc.2, the newest published
 * version, and can replace `lazyRoute` once a release has them.
 *
 * A screen the fan opens, the first one included, and whose module cannot be
 * imported calls `onOpenFailure`, which reloads the app; a failed prefetch does
 * not, because nothing on screen needs that file and a reload would lose what
 * the fan typed.
 */
export function createRouteModules(
	idle: IdleScheduler = whenIdle,
	onOpenFailure: () => void = reloadForMissingFiles,
): {
	lazyRoute: (load: () => Promise<RouteModule>) => NavigationStrategy
	onOpen: (load: () => Promise<RouteModule>) => () => Promise<RouteModule>
	prefetch: (ready?: () => Promise<void>) => void
} {
	const loaders: (() => Promise<RouteModule>)[] = []
	const onOpen = (
		load: () => Promise<RouteModule>,
	): (() => Promise<RouteModule>) => {
		let module: Promise<RouteModule> | undefined
		const get = (): Promise<RouteModule> => {
			// A failed import is retried on the next request.
			module ??= load().catch((err: unknown) => {
				module = undefined
				throw err
			})
			return module
		}
		loaders.push(get)
		return () =>
			get().catch((err: unknown) => {
				onOpenFailure()
				throw err
			})
	}
	return {
		onOpen,
		lazyRoute: (load) => new NavigationStrategy(onOpen(load)),
		prefetch(ready = () => Promise.resolve()) {
			const pending = [...loaders]
			const next = (): void => {
				// Each import waits for `ready`: a screen that started its entrance
				// after the queue did (Welcome, then Discovery) holds the rest back.
				void ready().then(() => {
					const load = pending.shift()
					if (!load) return
					// A failure is left to the route's own navigation.
					load().then(
						() => idle(next),
						() => idle(next),
					)
				})
			}
			idle(next)
		},
	}
}
