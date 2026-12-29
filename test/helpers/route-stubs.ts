import { CustomElement, INode, resolve } from 'aurelia'

/**
 * Controls the stubbed My Artists route: its `canLoad` can cancel a
 * navigation to it (`allow = false`) or fail it (`fail = true`); its
 * `loading`, which runs after the shell's `ShellRouteHook`, can fail
 * (`loadFail = true`) or take `loadMs` milliseconds (a `setTimeout`, so a test
 * with fake timers controls it); `onLoading` is called when it starts.
 */
export const myArtistsGuard: {
	allow: boolean
	fail: boolean
	loadFail: boolean
	loadMs: number
	onLoading: (() => void) | null
} = {
	allow: true,
	fail: false,
	loadFail: false,
	loadMs: 0,
	onLoading: null,
}

/**
 * Called by every stubbed route when it attaches, with its element, so a test
 * can see what the page found around it at that moment.
 */
export const routeAttached: { probe: ((el: HTMLElement) => void) | null } = {
	probe: null,
}

function kebab(name: string): string {
	return name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
}

/**
 * A stand-in module for a lazily-imported route: one custom element that
 * renders `<p data-route="<name>">`, so the real router can load and display it
 * without the route's full component tree. Use from a `vi.mock` factory:
 * `vi.mock('…/consent-route', () => import('…/route-stubs').then((m) => m.routeModule('ConsentRoute')))`.
 */
export function routeModule(exportName: string): Record<string, unknown> {
	const name = kebab(exportName)
	class Probed {
		private readonly host = resolve(INode) as HTMLElement
		attached(): void {
			routeAttached.probe?.(this.host)
		}
	}
	const Type =
		exportName === 'MyArtistsRoute'
			? class extends Probed {
					canLoad(): boolean {
						if (myArtistsGuard.fail) throw new Error('guard failed')
						return myArtistsGuard.allow
					}
					async loading(): Promise<void> {
						myArtistsGuard.onLoading?.()
						if (myArtistsGuard.loadMs > 0) {
							await new Promise((done) =>
								setTimeout(done, myArtistsGuard.loadMs),
							)
						}
						if (myArtistsGuard.loadFail) throw new Error('loading failed')
					}
				}
			: Probed
	return {
		[exportName]: CustomElement.define(
			{ name, template: `<p data-route="${name}"></p>` },
			Type,
		),
	}
}
