import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

import type { Page } from '@playwright/test'

/**
 * The venue scanner is a build of its own (`vite.reception.config.ts`), which
 * the app's preview server does not serve. A spec builds it once and answers a
 * made-up origin from the output.
 */

export const RECEPTION = 'http://reception.e2e.test'

const TYPES: Record<string, string> = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.json': 'application/json',
}

/** Builds the venue scanner into a temporary directory. */
export function buildReception(): string {
	const out = mkdtempSync(join(tmpdir(), 'reception-'))
	execFileSync(
		'node_modules/.bin/vite',
		[
			'build',
			'--config',
			'vite.reception.config.ts',
			'--outDir',
			out,
			'--emptyOutDir',
		],
		{ stdio: 'pipe' },
	)
	return out
}

export function removeReception(out: string): void {
	if (out) rmSync(out, { recursive: true, force: true })
}

/** Answers every request to `RECEPTION` from the build in `out`. */
export async function serveReception(page: Page, out: string): Promise<void> {
	await page.route(`${RECEPTION}/**`, (route) => {
		const { pathname } = new URL(route.request().url())
		const file = pathname === '/' ? '/reception.html' : pathname
		try {
			return route.fulfill({
				contentType: TYPES[extname(file)],
				body: readFileSync(join(out, file)),
			})
		} catch {
			return route.fulfill({ status: 404 })
		}
	})
}
