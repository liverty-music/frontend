/**
 * The dependencies that package.json pins to one exact version and that
 * `node_modules` holds at another (or not at all).
 *
 * A worktree keeps the install it was created with, so after `main` moves a
 * pin (Vitest 4.1.12 to 5.1.2, Playwright 1.64.1 to 1.66.0) its tools differ
 * from the lockfile's without any error: on 2026-12-16 the Storybook screenshot
 * stories rendered at 80 % size (Vitest 4 scales the tester iframe to fit the
 * window) and 71 baselines "failed" locally for that reason alone. A range
 * (`^`, `~`) is skipped: any installed version may satisfy it.
 */
export interface StaleDependency {
	name: string
	pinned: string
	installed: string | null
}

type Dependencies = Record<string, string> | undefined

const EXACT = /^\d+\.\d+\.\d+(-[\w.]+)?$/

export function staleDependencies(
	pkg: { dependencies?: Dependencies; devDependencies?: Dependencies },
	installedVersion: (name: string) => string | null,
): StaleDependency[] {
	const pins = { ...pkg.dependencies, ...pkg.devDependencies }
	return Object.entries(pins)
		.filter(([, pinned]) => EXACT.test(pinned))
		.map(([name, pinned]) => ({
			name,
			pinned,
			installed: installedVersion(name),
		}))
		.filter((dep) => dep.installed !== dep.pinned)
}
