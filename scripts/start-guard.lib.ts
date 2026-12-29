import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

/**
 * Builds `shared/start-guard/start-guard.ts` into the one classic script the
 * pages name `/start-guard.js`, for the Bun build (`scripts/build.ts`), the
 * reception build (`vite.reception.config.ts`) and the dev server
 * (`vite-plugin-start-guard.ts`). esbuild, because Vite runs on Node, where
 * `Bun.build` is not available. `development` keeps the `import.meta.env.DEV`
 * code, as the rest of that build does.
 */
export async function buildStartGuard({
	development,
}: {
	development: boolean
}): Promise<string> {
	const result = await build({
		absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
		entryPoints: ['shared/start-guard/start-guard.ts'],
		bundle: true,
		write: false,
		format: 'iife',
		platform: 'browser',
		target: 'es2024',
		minify: !development,
		charset: 'utf8',
		legalComments: 'none',
		// The error screen's styles come from the app's stylesheet, which the
		// page links.
		loader: { '.css': 'empty' },
		define: { 'import.meta.env.DEV': String(development) },
	})
	return result.outputFiles[0].text
}
