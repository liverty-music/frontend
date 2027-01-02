import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import {
	BUDGET_BYTES,
	deferredChunkProblems,
	descriptorProblems,
	embedsBase64,
	judge,
	START_UP_ROUTES,
	startUpScripts,
	startUpStylesheets,
	STYLESHEET_BUDGET_BYTES,
} from './verify-bundle-size.lib'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

const dist = mkdtempSync(join(tmpdir(), 'bundle-size-'))
afterAll(() => rmSync(dist, { recursive: true, force: true }))

describe('startUpScripts', () => {
	it.each([
		['relative imports (Rollup)', './'],
		['root-absolute imports (Bun)', '/assets/'],
	])(
		'counts the entry, the tab routes and their static imports once: %s',
		(_, base) => {
			mkdirSync(join(dist, 'assets'), { recursive: true })
			const write = (name: string, source: string) => {
				writeFileSync(join(dist, 'assets', name), source)
				writeFileSync(join(dist, 'assets', `${name}.br`), 'x'.repeat(10))
			}
			writeFileSync(
				join(dist, 'index.html'),
				'<script src="/assets/main-a.js"></script>',
			)
			write(
				'main-a.js',
				`import"${base}shared-b.js";import("${base}lazy-c.js")`,
			)
			write('shared-b.js', '')
			write('lazy-c.js', '')
			for (const route of START_UP_ROUTES) {
				write(`${route}-d.js`, `import{a}from"${base}shared-b.js"`)
			}

			const { files, bytes } = startUpScripts(dist)

			expect(files).not.toContain('lazy-c.js')
			expect(bytes).toBe((2 + START_UP_ROUTES.length) * 10)
		},
	)
})

describe('judge', () => {
	it(`@spec ${SPEC} "The start-up code of a build"`, () => {
		expect(judge(BUDGET_BYTES + 1000, BUDGET_BYTES)).toEqual({
			ok: false,
			report: '361.0 kB brotli (budget 360.0 kB)',
		})
		expect(judge(BUDGET_BYTES, BUDGET_BYTES).ok).toBe(true)
	})
})

describe('startUpStylesheets', () => {
	it(`counts the stylesheets index.html links @spec ${SPEC} "The start-up stylesheets of a build"`, () => {
		const build = mkdtempSync(join(dist, 'styles-'))
		mkdirSync(join(build, 'assets'))
		writeFileSync(
			join(build, 'index.html'),
			'<link href="https://fonts.googleapis.com/css2?family=X" rel="stylesheet"><link rel="stylesheet" crossorigin href="/assets/index-a.css">',
		)
		writeFileSync(join(build, 'assets/index-a.css.br'), 'x'.repeat(50_001))
		writeFileSync(join(build, 'assets/lazy-b.css.br'), 'x')

		const { files, bytes } = startUpStylesheets(build)

		expect(files).toEqual(['index-a.css'])
		expect(judge(bytes, STYLESHEET_BUDGET_BYTES).ok).toBe(false)
		expect(judge(bytes - 1, STYLESHEET_BUDGET_BYTES)).toEqual({
			ok: true,
			report: '50.0 kB brotli (budget 50.0 kB)',
		})
	})
})

describe('deferredChunkProblems', () => {
	const all = [
		'main-a1.js',
		'otel-init-Dz1.js',
		'qr-svg-B0.js',
		'web-vitals.attribution-BD.js',
	]
	const precache = all.map((f) => `assets/${f}`).join(',')

	it(`@spec ${SPEC} "The first screen leaves out what it does not use"`, () => {
		expect(deferredChunkProblems(all, ['main-a1.js'], precache)).toEqual([])
		// Imported statically: Rollup merges the module into its importer.
		expect(
			deferredChunkProblems(
				['main-a1.js', 'qr-svg-B0.js'],
				['main-a1.js'],
				precache,
			),
		).toEqual([
			'otel-init: no chunk of its own, so it is imported statically',
			'web-vitals.attribution: no chunk of its own, so it is imported statically',
		])
		// A chunk the start-up set pulls in.
		expect(
			deferredChunkProblems(all, ['main-a1.js', 'qr-svg-B0.js'], precache),
		).toEqual(['qr-svg: loaded at start-up'])
		// A chunk that merely starts with the name is another chunk.
		expect(
			deferredChunkProblems(['otel-initial-x.js'], [], precache).includes(
				'otel-init: loaded at start-up',
			),
		).toBe(false)
	})

	it(`@spec ${SPEC} "The encoder works without a connection"`, () => {
		expect(
			deferredChunkProblems(all, ['main-a1.js'], 'assets/main-a1.js'),
		).toEqual([
			'otel-init: not in the service worker precache',
			'web-vitals.attribution: not in the service worker precache',
			'qr-svg: not in the service worker precache',
		])
	})
})

describe('descriptorProblems', () => {
	const real = (pad: number) =>
		`fileDesc("${Buffer.from(`${' '.repeat(pad)}..buf.validate.FieldRules..`).toString('base64')}")`

	it(`@spec ${SPEC} "The validate descriptor is not in the start-up code"`, () => {
		// Found wherever the text falls in the base64 quads.
		for (const pad of [0, 1, 2, 3, 4]) {
			expect(embedsBase64(real(pad), 'buf.validate.FieldRules')).toBe(true)
		}
		expect(descriptorProblems([real(1)])).toEqual([
			'the descriptor of buf/validate/validate.proto is in the start-up files',
		])
		// The stub names the file and nothing else.
		expect(descriptorProblems(['name:"buf/validate/validate.proto"'])).toEqual(
			[],
		)
	})

	it(`@spec ${SPEC} "The backend's generated code is not in the start-up code"`, () => {
		const generated = `fileDesc("${Buffer.from('.entity/v1/artist.proto..liverty_music.entity.v1').toString('base64')}")`

		expect(descriptorProblems(['', generated])).toEqual([
			"the generated code of the backend's API is in the start-up files",
		])
		// An address in the code (`Service/Method` names) is no descriptor.
		expect(descriptorProblems(['"liverty_music.rpc.artist.v1"'])).toEqual([])
	})
})
