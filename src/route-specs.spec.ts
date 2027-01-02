import { NavigationStrategy, Route } from '@aurelia/router'
import { describe, expect, it } from 'vitest'

import { AppShell, routes, type ShellRouteData } from './app-shell'
import en from './locales/en/translation.json'
import ja from './locales/ja/translation.json'
import {
	ROUTE_SPECS,
	type RouteName,
	screenAt,
	titleKeyOf,
} from './route-specs'

interface TableRoute {
	id?: string
	path: string | string[]
	redirectTo?: string
	component?: unknown
	data?: ShellRouteData
}

const table = routes as TableRoute[]
const screens = table.filter((r) => r.redirectTo === undefined)

/** `new-lottery-entry` → `NewLotteryEntry`; `legal/terms` → `Terms`. */
function className(name: string): string {
	const last = name.split('/').at(-1) ?? name
	return `${last.replace(/(^|-)([a-z])/g, (_, __, c: string) => c.toUpperCase())}Route`
}

/** `timetable` → `timetable/timetable-route`; `legal/terms` → `legal/terms-route`. */
function modulePath(name: string): string {
	return name.includes('/') ? `${name}-route` : `${name}/${name}-route`
}

// Eager: every route module is loaded once while the file is collected, not
// inside a test. A route's first import transforms its whole module graph,
// which on a loaded machine took longer than a test's 5 s (the welcome route
// timed out in the pre-push gate on 2026-12-01); the tests then only compare
// modules that are already loaded.
const modules = import.meta.glob<Record<string, unknown>>(
	'./routes/**/*-route.ts',
	{ eager: true },
)

/** The module the route's component imports when the screen is opened. */
async function componentModule(
	route: TableRoute,
): Promise<Record<string, unknown>> {
	return (
		route.component as unknown as {
			getComponent: () => Promise<Record<string, unknown>>
		}
	).getComponent()
}

// OpenSpec change `unify-fan-web-naming`, design D2: the route table follows
// the list of spec names and addresses, so a renamed screen or a moved address
// that one of them misses fails here.
describe('route specs', () => {
	it('lets only the callbacks, the identity verification and the legal documents load in an in-app browser', () => {
		const exempt = screens.filter((r) => r.data?.inAppBrowser).map((r) => r.id)

		expect(exempt).toEqual([
			'sign-in-callback',
			'passkeys-callback',
			'identity-verification-callback',
			'legal/terms',
			'legal/privacy',
			'legal/licenses',
			'legal/commercial-transactions',
		])
	})

	// An `import()` promise in the table is fetched when the app starts, and the
	// router waits for it: the app then needs that file to start on any address.
	// @spec components/infrastructure/fan/web/global/page-delivery "Another screen's file cannot be loaded"
	it('imports no screen while the app starts', () => {
		const config = Route.getConfig(AppShell)
		const eager = (config.routes as TableRoute[]).filter(
			(r) =>
				r.redirectTo === undefined &&
				!(r.component instanceof NavigationStrategy),
		)
		expect(eager.map((r) => r.id)).toEqual([])
		expect(config.fallback).toBeTypeOf('function')
	})

	it('has one route for every listed screen and no other', () => {
		expect(screens.map((r) => r.id).sort()).toEqual(
			Object.keys(ROUTE_SPECS).sort(),
		)
	})

	describe.each(Object.keys(ROUTE_SPECS) as RouteName[])('%s', (name) => {
		const route = () => {
			const found = screens.find((r) => r.id === name)
			if (!found) throw new Error(`no route for ${name}`)
			return found
		}

		it('is served at the address of its spec', () => {
			expect(route().path).toBe(ROUTE_SPECS[name].path)
		})

		it('takes its title from nav.<name>', () => {
			expect(route().data?.titleKey).toBe(titleKeyOf(name))
		})

		it('imports ./routes/<name>/<name>-route, which exports <Name>Route', async () => {
			const path = `./routes/${modulePath(name)}.ts`
			expect(Object.keys(modules)).toContain(path)
			const module = await componentModule(route())
			const expected = modules[path]
			expect(module).toBe(expected)
			expect(Object.keys(module)).toContain(className(name))
		})
	})

	it.each([
		['/', 'welcome'],
		['/welcome/', 'welcome'],
		['/timetable', 'timetable'],
		['/timetable/pick', 'timetable-pick'],
		['/concerts/c1', 'concert'],
		['/concerts/c1/checkout', 'checkout'],
		['/concerts', undefined],
	])('knows the screen that %s opens', (pathname, name) => {
		expect(screenAt(pathname)).toBe(name as RouteName | undefined)
	})

	// @spec components/infrastructure/fan/web/global/i18n "Screen titles are invariant across locales"
	it('titles every screen with the same English in Japanese and English', () => {
		const navOf = (catalog: { nav: Record<string, string> }, key: string) =>
			catalog.nav[key.replace(/^nav\./, '')]
		for (const name of Object.keys(ROUTE_SPECS) as RouteName[]) {
			const key = titleKeyOf(name)
			expect(navOf(en, key), key).toBeTruthy()
			expect(navOf(ja, key), key).toBe(navOf(en, key))
		}
		expect(navOf(ja, 'nav.notFound')).toBe(navOf(en, 'nav.notFound'))
	})
})
