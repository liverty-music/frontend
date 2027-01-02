import { describe, expect, it } from 'vitest'

import {
	contentName,
	inlineDefaultCssImports,
	leakedSource,
	offlinePage,
	pageWithPreloads,
	rewriteWorkerUrls,
	routeChunks,
	stripSourceMapReference,
	unusedStylesheets,
	withBuildId,
	withRoutePreloads,
	workerScripts,
} from './build.lib'

const SPEC = 'components/infrastructure/fan/web/global/service-worker'

describe('contentName', () => {
	it('names a file by its content', () => {
		const name = contentName('start-guard.js', 'a')

		expect(name).toMatch(/^start-guard-[0-9a-f]{8}\.js$/)
		expect(contentName('start-guard.js', 'a')).toBe(name)
		expect(contentName('start-guard.js', 'b')).not.toBe(name)
	})
})

describe('offlinePage', () => {
	it('drops what the web server fills in and keeps the rest', () => {
		const page = [
			'<head>',
			'  <!-- Written by Caddy. -->',
			'  <!--{{if not $preview}}-->',
			'  <title>Liverty Music</title>',
			'  <!--{{end}}-->',
			'  <!--{{printf `<link href="%s">` .Path}}-->',
			'</head>',
			'',
		].join('\n')

		expect(offlinePage(page)).toBe(
			[
				'<head>',
				'  <!-- Written by Caddy. -->',
				'  <title>Liverty Music</title>',
				'</head>',
				'',
			].join('\n'),
		)
	})
})

describe('leakedSource', () => {
	const map = '/repo/dist/assets/index-abc.js.map'

	it(`@spec ${SPEC} "The fan app is built"`, () => {
		expect(
			leakedSource('/repo', map, ['../../src/a.ts', '../../admin/x.ts']),
		).toBe('/repo/admin/x.ts')
	})

	it('finds an organizer source', () => {
		expect(leakedSource('/repo', map, ['../../organizer/y.ts'])).toBe(
			'/repo/organizer/y.ts',
		)
	})

	it('passes shared and fan sources and a package named like an app', () => {
		expect(
			leakedSource('/repo', map, [
				'../../src/a.ts',
				'../../shared/b.ts',
				'../../node_modules/admin/index.js',
			]),
		).toBeUndefined()
	})
})

describe('stripSourceMapReference', () => {
	it('removes the comment and keeps the chunk ID line hog adds after it', () => {
		expect(
			stripSourceMapReference(
				'a();\n//# sourceMappingURL=a.js.map\n//# chunkId=1\n',
			),
		).toBe('a();\n//# chunkId=1\n')
	})

	it('leaves the same text inside a line of code alone', () => {
		const code =
			'var s="//# sourceMappingURL=x";\nb();\n//# sourceMappingURL=a.js.map'
		expect(stripSourceMapReference(code)).toBe(
			'var s="//# sourceMappingURL=x";\nb();\n',
		)
	})
})

describe('worker scripts', () => {
	const code = `new Worker(new URL('./sprite-worker.ts', import.meta.url), { type: 'module' })`

	it('finds the script a Worker names, as an absolute path', () => {
		expect(workerScripts(code, '/repo/src/a')).toEqual([
			'/repo/src/a/sprite-worker.ts',
		])
	})

	it('names the file the build wrote instead', () => {
		expect(
			rewriteWorkerUrls(code, '/repo/src/a', (script) => {
				expect(script).toBe('/repo/src/a/sprite-worker.ts')
				return '/assets/sprite-worker-abc.js'
			}),
		).toBe(
			`new Worker(new URL("/assets/sprite-worker-abc.js", location.origin), { type: 'module' })`,
		)
	})

	it('leaves a URL of an absolute address or another file type alone', () => {
		const other = `new URL('https://x.test/a.ts', import.meta.url); new URL('./a.json', import.meta.url)`
		expect(workerScripts(other, '/r')).toEqual([])
		expect(rewriteWorkerUrls(other, '/r', () => 'x')).toBe(other)
	})
})

describe('inlineDefaultCssImports', () => {
	it('turns a default import of a stylesheet into its inline string', () => {
		expect(
			inlineDefaultCssImports(
				'import d0 from "./a.css";\nimport d3 from \'../b/c.css\';',
			),
		).toBe(
			'import d0 from "./a.css?inline";\nimport d3 from \'../b/c.css?inline\';',
		)
	})

	it('leaves a side-effect import and an already inline one alone', () => {
		const code = 'import "./a.css";\nimport d from "./b.css?inline";'
		expect(inlineDefaultCssImports(code)).toBe(code)
	})
})

describe('unusedStylesheets', () => {
	it('names the stylesheets no page and no script loads', () => {
		expect(
			unusedStylesheets(
				new Map([
					['/dist/index.html', '<link href="/assets/index-a.css">'],
					['/dist/assets/index-b.js', 'load("/assets/lazy-c.css")'],
					['/dist/assets/index-a.css', '/* route-d.css */'],
					['/dist/assets/lazy-c.css', ''],
					['/dist/assets/route-d.css', ''],
				]),
			),
		).toEqual(['/dist/assets/route-d.css'])
	})
})

describe('withBuildId', () => {
	it('names the build before anything else in the head', () => {
		expect(
			withBuildId('<html><head><script></script></head></html>', 'b1'),
		).toBe(
			'<html><head><meta name="app-build" content="b1"><script></script></head></html>',
		)
	})

	it('fails on a page without a head', () => {
		expect(() => withBuildId('<html></html>', 'b1')).toThrow('<head>')
	})
})

describe('the preloads of the opened screen', () => {
	const routes = {
		home: { path: 'home' },
		'legal/terms': { path: 'legal/terms' },
		order: { path: 'orders/:orderId' },
	}
	const code = new Map([
		['index-main.js', 'import{a}from"/assets/index-shared.js";'],
		['index-shared.js', ''],
		[
			'home-route-aa.js',
			'import{a}from"/assets/index-main.js";import{b}from"/assets/index-own.js";import("/assets/index-later.js")',
		],
		['index-own.js', 'import{c}from"/assets/index-deep.js";'],
		['index-deep.js', 'import{a}from"/assets/index-shared.js";'],
		['index-later.js', ''],
		['terms-route-bb.js', ''],
		['order-route-cc.js', ''],
		['new-order-route-dd.js', ''],
		['order-client-ee.js', 'import{r}from"/assets/index-rpc.js";'],
		['index-rpc.js', 'import{a}from"/assets/index-shared.js";'],
	])

	it('are its module and what that imports, without what the entry loads', () => {
		expect(routeChunks(routes, code, 'index-main.js')).toEqual(
			new Map([
				['home', ['home-route-aa.js', 'index-own.js', 'index-deep.js']],
				['legal/terms', ['terms-route-bb.js']],
				['order', ['order-route-cc.js']],
			]),
		)
	})

	it('fail the build when a screen has no chunk of its own', () => {
		expect(() =>
			routeChunks({ gone: { path: 'gone' } }, code, 'index-main.js'),
		).toThrow('0 chunks for gone-route')
	})

	it('name the clients the screen calls while it opens', () => {
		const order = { path: 'orders/:orderId', rpcClients: ['order'] }

		expect(routeChunks({ order }, code, 'index-main.js')).toEqual(
			new Map([
				['order', ['order-route-cc.js', 'order-client-ee.js', 'index-rpc.js']],
			]),
		)
		expect(() =>
			routeChunks(
				{ order: { ...order, rpcClients: ['gone'] } },
				code,
				'index-main.js',
			),
		).toThrow('0 chunks for gone-client')
	})

	it('are lines only the web server fills in, last in the head', () => {
		const html = '<head><script></script></head><body></body>'
		const page = withRoutePreloads(
			html,
			{ home: routes.home, order: routes.order },
			'home',
			new Map([
				['home', ['a.js']],
				['order', ['b.js']],
			]),
		)

		expect(page).toBe(
			[
				'<head><script></script>',
				'<!--{{if regexMatch `^/home/?$|^/$` .OriginalReq.URL.Path}}-->',
				'<!--{{`<link rel="modulepreload" crossorigin href="/assets/a.js">`}}-->',
				'<!--{{end}}-->',
				'<!--{{if regexMatch `^/orders/[^/]+/?$` .OriginalReq.URL.Path}}-->',
				'<!--{{`<link rel="modulepreload" crossorigin href="/assets/b.js">`}}-->',
				'<!--{{end}}-->',
				'</head><body></body>',
			].join('\n'),
		)
		expect(offlinePage(page)).not.toContain('/assets/')

		const opened = pageWithPreloads(page, '/orders/o1')
		expect(opened).toContain(
			'\n<link rel="modulepreload" crossorigin href="/assets/b.js">\n',
		)
		expect(opened).not.toContain('a.js')
		expect(opened).not.toContain('{{')
	})
})
