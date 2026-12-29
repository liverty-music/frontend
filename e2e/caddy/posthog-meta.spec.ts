/**
 * The fan web's Caddy writes PostHog's address and key and the release from the
 * mounted `/config.json` into the page, for the start guard (OpenSpec change
 * `report-bootstrap-failures`, design D1). A template error would answer 500
 * for every page, so it must take any file.
 *
 * Needs Docker and a build in `dist/`:
 *   bun run build && bun run test:caddy
 */
import { rmSync, writeFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

import { type FanWeb, startFanWeb } from './fan-web'

const NAMES = [
	'posthog-api-host',
	'posthog-project-key',
	'release-version',
] as const

type Metas = Partial<Record<(typeof NAMES)[number], string>>

const VALID =
	'{"posthogApiHost":"https://eu.i.posthog.com","posthogProjectKey":"phc_key","releaseVersion":"v1.2.3","logLevel":"warn"}'
const ALL: Metas = {
	'posthog-api-host': 'https://eu.i.posthog.com',
	'posthog-project-key': 'phc_key',
	'release-version': 'v1.2.3',
}

const CASES: { name: string; config: string | null; metas: Metas }[] = [
	{ name: 'a valid file', config: VALID, metas: ALL },
	{
		name: 'a file with a comma too many',
		config: VALID.replace(/}$/, ',}'),
		metas: ALL,
	},
	{
		name: 'a file cut off at its end',
		config: VALID.slice(0, VALID.indexOf('"logLevel"')),
		metas: ALL,
	},
	{
		name: 'a number as the address',
		config: VALID.replace('"https://eu.i.posthog.com"', '5'),
		metas: {
			'posthog-project-key': 'phc_key',
			'release-version': 'v1.2.3',
		},
	},
	{
		name: 'a value that holds markup',
		config: VALID.replace('phc_key', `<script>alert('&')</script>`),
		metas: {
			...ALL,
			'posthog-project-key':
				'&lt;script&gt;alert(&#39;&amp;&#39;)&lt;/script&gt;',
		},
	},
	{ name: 'an empty object', config: '{}', metas: {} },
	{ name: 'a file that is not JSON', config: 'not json', metas: {} },
	{ name: 'an array', config: '[1,2]', metas: {} },
	{ name: 'null', config: 'null', metas: {} },
	{ name: 'an empty file', config: '', metas: {} },
	{ name: 'no file', config: null, metas: {} },
]

let web: FanWeb

test.beforeAll(async () => {
	// The first pull on a machine downloads the image.
	test.setTimeout(5 * 60 * 1000)
	web = await startFanWeb((own) => own)
})

test.afterAll(() => web?.stop())

for (const { name, config, metas } of CASES) {
	test(`writes the page with ${name}`, async () => {
		if (config === null) rmSync(web.configFile, { force: true })
		else writeFileSync(web.configFile, config)

		for (const path of ['/', '/welcome', '/concerts/0190a000']) {
			const response = await fetch(`${web.base}${path}`)
			expect(response.status, path).toBe(200)
			const page = await response.text()
			const written: Metas = {}
			for (const meta of NAMES) {
				const found = new RegExp(`<meta name="${meta}" content="([^"]*)">`)
				const content = found.exec(page)?.[1]
				if (content !== undefined) written[meta] = content
			}
			expect(written, path).toEqual(metas)
			expect(page, path).not.toContain('<script>alert')
		}
	})
}
