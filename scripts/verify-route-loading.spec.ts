import { describe, expect, it } from 'vitest'

import { checkRouteLoading } from './verify-route-loading.lib'

function file(path: string, source: string) {
	return [{ path, source }]
}

describe('checkRouteLoading', () => {
	// @spec components/infrastructure/fan/web/global/bottom-nav-bar "A newly added bottom-nav tab is covered"
	it('catches the Settings regression this check exists for', () => {
		// Verbatim shape of the bug: Settings awaited two calls, one an RPC, so
		// tapping its bottom-nav tab held the previous screen until the network
		// answered. It survived because the capability named only the three tabs
		// that existed when it was written.
		const result = checkRouteLoading(
			file(
				'src/routes/settings/settings-route.ts',
				`export class SettingsRoute {
					public async loading(): Promise<void> {
						await this.resolveNotificationToggleState()
						await this.loadVerificationStatus()
					}
				}`,
			),
		)

		expect(result.kind).toBe('failed')
		if (result.kind !== 'failed') return
		expect(result.failures).toHaveLength(2)
		expect(result.failures[0].kind).toBe('awaits-in-loading')
	})

	it('accepts the non-blocking shape my-artists documents', () => {
		const result = checkRouteLoading(
			file(
				'src/routes/my-artists/my-artists-route.ts',
				`export class MyArtistsRoute {
					public async loading(): Promise<void> {
						this.isLoading = true
						void this.loadArtists()
					}
				}`,
			),
		)

		expect(result.kind).toBe('ok')
	})

	it('ignores an await that belongs to a nested function, not to the hook', () => {
		// The hook returns before this runs, so it holds nothing.
		const result = checkRouteLoading(
			file(
				'src/routes/x/x-route.ts',
				`export class XRoute {
					public loading(): void {
						void (async () => {
							await this.load()
						})()
					}
				}`,
			),
		)

		expect(result.kind).toBe('ok')
	})

	it('catches assigning a cache read to render state in the hook', () => {
		// Render state assigned from a cache in a router hook — the shape the
		// timetable once had. The component lifecycle is where it belongs.
		const result = checkRouteLoading(
			file(
				'src/routes/timetable/timetable-route.ts',
				`export class TimetableRoute {
					public async loading(): Promise<void> {
						this.dateGroups = this.concertService.peekDateGroups()
					}
				}`,
			),
		)

		expect(result.kind).toBe('failed')
		if (result.kind !== 'failed') return
		expect(result.failures[0].kind).toBe('assigns-cache-in-loading')
		expect(result.failures[0].detail).toContain('dateGroups')
	})

	it('lets an allowlisted route block, so exceptions are argued once and visible', () => {
		const blocking = file(
			'src/routes/gate/gate-route.ts',
			`export class GateRoute {
				public async loading(): Promise<void> {
					const outcome = await this.gate.check()
				}
			}`,
		)

		expect(checkRouteLoading(blocking).kind).toBe('failed')
		expect(
			checkRouteLoading(blocking, {
				'gate-route.ts': 'Must not show a step the fan is not eligible for.',
			}).kind,
		).toBe('ok')
	})

	it('ignores a route with no loading hook at all', () => {
		const result = checkRouteLoading(
			file(
				'src/routes/consent/consent-route.ts',
				'export class ConsentRoute {}',
			),
		)

		expect(result.kind).toBe('ok')
	})
})
