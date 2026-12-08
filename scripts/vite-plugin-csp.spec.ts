import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readPolicy } from './vite-plugin-csp'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

const read = (file: string) =>
	readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8')

describe('Content-Security-Policy', () => {
	it(`@spec ${SPEC} "A page is opened"`, () => {
		const caddyfile = read('Caddyfile')

		expect(caddyfile).toContain('match header Content-Type text/html*')
		expect(readPolicy('Caddyfile')).toContain("default-src 'self'")
		expect(read('index.html')).not.toContain('http-equiv')
	})

	it.each([
		['index.html', 'Caddyfile'],
		['admin.html', 'Caddyfile.admin'],
		['organizer.html', 'Caddyfile.organizer'],
	])('%s takes its policy from the %s header only', (html, caddyfile) => {
		expect(readPolicy(caddyfile)).toContain("script-src 'self'")
		expect(read(html)).not.toContain('http-equiv="Content-Security-Policy"')
	})
})
