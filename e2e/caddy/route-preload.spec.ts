/**
 * The chunks the fan web's Caddy has the browser preload: those of the screen
 * the page is opened on, and no other screen's (`withRoutePreloads` in
 * scripts/build.lib.ts writes the template lines).
 *
 * Needs Docker and a build in `dist/`:
 *   bun run build && bun run test:caddy
 */
import { basename } from 'node:path'

import { expect, test } from '@playwright/test'

import { ROOT_SCREEN, ROUTE_SPECS, type RouteName } from '../../src/route-specs'
import { type FanWeb, startFanWeb } from './fan-web'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'
const ID = '0190a000-0000-7000-8000-000000000001'

let web: FanWeb

test.beforeAll(async () => {
	// The first pull on a machine downloads the image.
	test.setTimeout(5 * 60 * 1000)
	web = await startFanWeb((own) => own)
})

test.afterAll(() => web?.stop())

/** The files the page at `path` has the browser preload. */
async function preloads(path: string): Promise<string[]> {
	const html = await fetch(`${web.base}${path}`).then((r) => r.text())
	expect(html, path).not.toContain('{{')
	return [
		...html.matchAll(/<link rel="modulepreload" crossorigin href="([^"]+)">/g),
	].map((m) => m[1])
}

/** The route modules among `files`, by name. */
const routeModules = (files: string[]) =>
	files
		.map((file) => basename(file).match(/^(.+-route)-\w+\.js$/)?.[1])
		.filter((name) => name !== undefined)

test(`@spec ${SPEC} "The opened screen's files are requested with the page"`, async () => {
	for (const name of Object.keys(ROUTE_SPECS) as RouteName[]) {
		const path = `/${ROUTE_SPECS[name].path.replace(/:\w+/g, ID)}`
		const files = await preloads(path)

		expect(routeModules(files), path).toEqual([`${basename(name)}-route`])
		for (const file of files) {
			const response = await fetch(`${web.base}${file}`)
			expect(response.status, file).toBe(200)
		}
	}
})

test('the root address preloads the screen it leads to', async () => {
	const files = await preloads('/')

	expect(routeModules(files)).toEqual([`${ROOT_SCREEN}-route`])
	expect(files).toEqual(await preloads(`/${ROUTE_SPECS[ROOT_SCREEN].path}`))
})

test('a query changes nothing and an unknown address preloads nothing', async () => {
	expect(await preloads('/settings?a=/welcome')).toEqual(
		await preloads('/settings'),
	)
	expect(await preloads('/no-such-screen')).toEqual([])
})
