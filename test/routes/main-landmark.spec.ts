import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '../../src')
const CAPABILITY = 'components/infrastructure/fan/web/global/app-shell'

/** `./routes/<name>/<file>` of every route component the shell lists. */
const routeModules = [
	...readFileSync(join(SRC, 'app-shell.ts'), 'utf8').matchAll(
		/import\(\s*'(\.\/routes\/[^']+)'\s*\)/g,
	),
].map((m) => m[1])

/**
 * The template a route's view model renders: the route's own `.html`, and for
 * the two legal documents the `legal-document` component their template is.
 */
function templateOf(module: string): string {
	const html = readFileSync(join(SRC, `${module}.html`), 'utf8')
	return html.includes('<legal-document')
		? readFileSync(
				join(SRC, 'components/legal-document/legal-document.html'),
				'utf8',
			)
		: html
}

/** A `<main>` element, or a `<template role="main">` that gives its host the landmark. */
const landmarks = (html: string) =>
	html.match(/<main[\s>]|<template[^>]*\srole="main"/g) ?? []

describe('main landmark of every fan route', () => {
	it('reads the routes from the shell', () => {
		// A change of the route table's shape must not silently empty the check.
		expect(routeModules.length).toBeGreaterThan(25)
		expect(dirname(routeModules[0])).toBe('./routes/timetable')
	})

	for (const module of routeModules) {
		// @spec components/infrastructure/fan/web/global/app-shell "A fan screen has exactly one main landmark"
		it(`@spec ${CAPABILITY} "A fan screen has exactly one main landmark" ${module}`, () => {
			expect(landmarks(templateOf(module))).toHaveLength(1)
		})
	}
})
