import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import type { Connect, Plugin } from 'vite'

/** The `Content-Security-Policy` a Caddyfile sets, so it is written once. */
export function readPolicy(caddyfile: string): string {
	const source = readFileSync(
		fileURLToPath(new URL(`../${caddyfile}`, import.meta.url)),
		'utf8',
	)
	const policy = /^\s*Content-Security-Policy "([^"]+)"$/m.exec(source)?.[1]
	if (!policy) throw new Error(`No Content-Security-Policy in ${caddyfile}`)
	return policy
}

/**
 * Sends each app's production Content-Security-Policy from Vite's dev and
 * preview servers, so local runs and the e2e suites run under the same policy
 * as the Caddy images. The entry is chosen by the request path, as the dev
 * server serves the three apps of this build from one origin.
 */
export function csp(): Plugin {
	const fan = readPolicy('Caddyfile')
	const admin = readPolicy('Caddyfile.admin')
	const organizer = readPolicy('Caddyfile.organizer')

	const send: Connect.NextHandleFunction = (req, res, next) => {
		if (req.headers.accept?.includes('text/html')) {
			const path = req.url ?? '/'
			res.setHeader(
				'Content-Security-Policy',
				path.startsWith('/admin')
					? admin
					: path.startsWith('/organizer')
						? organizer
						: fan,
			)
		}
		next()
	}

	return {
		name: 'csp-headers',
		configureServer(server) {
			server.middlewares.use(send)
		},
		configurePreviewServer(server) {
			server.middlewares.use(send)
		},
	}
}
