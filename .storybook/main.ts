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
	// Storybook's builder-vite auto-loads the app `vite.config.ts`; its dev and
	// preview server plugin (the CSP) must not leak into the Storybook and
	// component-test build (design D6 / Risk R2). The app's production build is
	// `scripts/build.ts`, not Vite, so no build plugin is left to strip. The
	// `@aurelia/storybook` preset already adds the Aurelia Vite plugin and keeps
	// the runtime out of pre-bundling.
	viteFinal: async (config) => {
		// The app's CSP would block Storybook's own inline scripts.
		config.plugins = (config.plugins ?? [])
			.flat(Number.POSITIVE_INFINITY)
			.filter(
				(plugin) =>
					!(
						plugin &&
						typeof plugin === 'object' &&
						'name' in plugin &&
						plugin.name === 'csp-headers'
					),
			)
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
