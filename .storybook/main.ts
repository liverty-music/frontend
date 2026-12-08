import { fileURLToPath } from 'node:url'
import { defineMain } from '@aurelia/storybook/node'

export default defineMain({
	stories: [
		// Every source root of the app build (vite.config.ts), so a story under
		// any of them is shown here and run by the storybook Vitest projects.
		'../src/**/*.stories.@(ts|tsx|js|jsx|mdx)',
		'../admin/**/*.stories.@(ts|tsx|js|jsx|mdx)',
		'../organizer/**/*.stories.@(ts|tsx|js|jsx|mdx)',
		'../reception/**/*.stories.@(ts|tsx|js|jsx|mdx)',
		'../shared/**/*.stories.@(ts|tsx|js|jsx|mdx)',
	],
	addons: [
		'@storybook/addon-a11y',
		'@storybook/addon-docs',
		'@storybook/addon-vitest',
	],
	framework: {
		name: '@aurelia/storybook',
		options: {},
	},
	core: {
		builder: '@storybook/builder-vite',
	},
	// Storybook's builder-vite auto-loads the app `vite.config.ts`, which carries
	// build-only concerns that must not leak into the Storybook/component-test
	// build (design D6 / Risk R2): `VitePWA` (injectManifest fails on Storybook's
	// own bundle) and the three-entry `rollupOptions.input`. The `@aurelia/storybook`
	// preset already adds the Aurelia Vite plugin and keeps the runtime out of
	// pre-bundling, so we only strip the app's build-time plugins/inputs here.
	viteFinal: async (config) => {
		// VitePWA registers as a nested array of sub-plugins, so flatten before
		// filtering by the shared `vite-plugin-pwa*` name prefix.
		config.plugins = (config.plugins ?? [])
			.flat(Number.POSITIVE_INFINITY)
			.filter((plugin) => {
				const name =
					plugin && typeof plugin === 'object' && 'name' in plugin
						? (plugin as { name?: string }).name
						: undefined
				// The app's CSP would block Storybook's own inline scripts.
				return !name?.startsWith('vite-plugin-pwa') && name !== 'csp-headers'
			})
		// `vitest/browser` exists only in a Vitest run; in the Storybook UI a
		// stand-in lets the console stories that import it render.
		if (!process.env.VITEST) {
			config.resolve = {
				...config.resolve,
				alias: [
					...(Array.isArray(config.resolve?.alias)
						? config.resolve.alias
						: Object.entries(config.resolve?.alias ?? {}).map(
								([find, replacement]) => ({ find, replacement }),
							)),
					{
						find: 'vitest/browser',
						replacement: fileURLToPath(
							new URL('./vitest-browser-shim.ts', import.meta.url),
						),
					},
				],
			}
		}
		if (config.build?.rollupOptions?.input) {
			config.build.rollupOptions.input = undefined
		}
		return config
	},
})
