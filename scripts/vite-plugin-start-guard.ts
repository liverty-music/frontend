import type { Plugin } from 'vite'

import { buildStartGuard } from './start-guard.lib'

/**
 * Answers `/start-guard.js` on the dev server, which the pages name; a build
 * writes the file itself (`scripts/build.ts`, `vite.reception.config.ts`).
 * Built on each request, so an edit of its sources shows on a reload.
 */
export function startGuard(): Plugin {
	return {
		name: 'start-guard',
		configureServer(server) {
			server.middlewares.use('/start-guard.js', (_req, res, next) => {
				buildStartGuard({ development: true }).then((code) => {
					res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
					res.setHeader('Cache-Control', 'no-cache')
					res.end(code)
				}, next)
			})
		},
	}
}
