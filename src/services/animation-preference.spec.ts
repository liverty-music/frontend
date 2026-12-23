import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AnimationPreference } from './animation-preference'

/** The device's reduced-motion setting, turned by the test. */
function fakeSetting(matches: boolean) {
	const listeners: Array<() => void> = []
	const query = {
		matches,
		addEventListener: (_: string, listener: () => void) => {
			listeners.push(listener)
		},
	}
	vi.spyOn(window, 'matchMedia').mockReturnValue(
		query as unknown as MediaQueryList,
	)
	return (next: boolean) => {
		query.matches = next
		for (const listener of listeners) listener()
	}
}

describe('AnimationPreference', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	afterEach(() => {
		vi.restoreAllMocks()
		delete document.documentElement.dataset.animation
	})

	it('follows the device while the fan has not chosen', () => {
		const set = fakeSetting(false)
		const preference = new AnimationPreference()
		expect(preference.reducedMotion).toBe(false)
		expect(preference.enabled).toBe(true)

		set(true)
		expect(preference.reducedMotion).toBe(true)
		expect(preference.enabled).toBe(false)
		expect(document.documentElement.dataset.animation).toBe('off')
	})

	it("keeps the fan's choice for the decorative loops only", () => {
		const set = fakeSetting(true)
		const preference = new AnimationPreference()
		preference.toggle()

		set(false)
		set(true)
		expect(preference.enabled).toBe(true)
		expect(preference.reducedMotion).toBe(true)
	})
})
