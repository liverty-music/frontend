import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ArtistHypeRow } from '../../src/routes/my-artists/artist-hype-row'
import { HypeDotRadio } from '../../src/routes/my-artists/hype-dot-radio'

type Level = 'watch' | 'home' | 'nearby' | 'away'
const LEVELS: Level[] = ['watch', 'home', 'nearby', 'away']

/**
 * One artist's row in a table, with a page that answers the row's
 * `hype-changed` event as `answer` says: it keeps the pick, puts the previous
 * level back at once, or puts it back later (a failed save).
 */
async function render(answer: 'keep' | 'revert-now' | 'revert-later') {
	const artist = { artist: { id: 'a1', name: 'Band' }, hype: 'home' as Level }
	const page = {
		artist,
		onHype: (detail: { artist: typeof artist; level: Level }) => {
			const previous = artist.hype
			artist.hype = detail.level
			if (answer === 'revert-now') artist.hype = previous
			if (answer === 'revert-later') {
				setTimeout(() => {
					artist.hype = previous
				}, 0)
			}
		},
	}
	const fixture = await createFixture
		.html(
			`<table><tbody><tr as-element="artist-hype-row" artist.bind="artist" editing.bind="false" hype-changed.trigger="onHype($event.detail)"></tr></tbody></table>`,
		)
		.component(page)
		.deps(ArtistHypeRow, HypeDotRadio)
		.build().started
	await tasksSettled()
	const radios = [
		...fixture.appHost.querySelectorAll<HTMLInputElement>(
			'input[type="radio"]',
		),
	]
	/** The levels whose radio is checked. */
	const checked = () => radios.flatMap((r, i) => (r.checked ? [LEVELS[i]] : []))
	/** The level whose dot sends out a burst, if any. */
	const burst = () => {
		const el = fixture.appHost.querySelector('.hype-burst')
		const dot = el?.parentElement?.querySelector<HTMLElement>('.hype-dot')
		return dot
			? LEVELS[
					radios.indexOf(
						dot.parentElement?.querySelector('input') as HTMLInputElement,
					)
				]
			: null
	}
	/** Tap the radio of `level` and let the screen follow. */
	const pick = async (level: Level) => {
		radios[LEVELS.indexOf(level)].click()
		await tasksSettled()
	}
	return { fixture, radios, checked, burst, pick }
}

describe('artist hype row radios', () => {
	// @spec components/infrastructure/fan/web/route/my-artists "A screen reader hears the levels"
	it('checks exactly the radio of the artist’s current level from the first display on', async () => {
		const { fixture, radios, checked } = await render('keep')

		expect(radios).toHaveLength(4)
		expect(radios.every((r) => r.name === 'hype-a1')).toBe(true)
		// Each choice is named by the artist and the level.
		const names = radios.map((r) =>
			r.closest('hype-dot-radio, label')?.textContent?.trim(),
		)
		expect(new Set(names).size).toBe(4)
		for (const name of names) expect(name).toMatch(/^[^,]+, .+/)
		expect(checked()).toEqual(['home'])
		await fixture.stop(true)
	})

	it('checks the tapped radio when the page keeps the pick', async () => {
		const { fixture, radios, checked } = await render('keep')

		radios[2].click()
		await tasksSettled()

		expect(checked()).toEqual(['nearby'])
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Hype change fails"
	it('checks the previous level’s radio again when the page puts it back at once', async () => {
		const { fixture, radios, checked } = await render('revert-now')

		radios[3].click()
		await tasksSettled()

		expect(checked()).toEqual(['home'])
		expect(radios[3].checked).toBe(false)
		await fixture.stop(true)
	})

	it('checks the previous level’s radio again when the page puts it back later', async () => {
		const { fixture, radios, checked } = await render('revert-later')

		radios[3].click()
		await new Promise((r) => setTimeout(r, 10))
		await tasksSettled()

		expect(checked()).toEqual(['home'])
		expect(radios[3].checked).toBe(false)
		await fixture.stop(true)
	})
})

describe('the burst of a raised level', () => {
	afterEach(() => vi.restoreAllMocks())

	// @spec components/infrastructure/fan/web/route/my-artists "Raising to Away"
	it('spreads once from the dot the fan raised to', async () => {
		const { fixture, burst, pick } = await render('keep')
		expect(burst()).toBeNull()

		await pick('away')
		expect(burst()).toBe('away')

		fixture.appHost
			.querySelector('.hype-burst')
			?.dispatchEvent(new Event('animationend', { bubbles: true }))
		await tasksSettled()
		expect(burst()).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Lowering"
	it('does not play when the level is lowered', async () => {
		const { fixture, burst, pick } = await render('keep')
		await pick('away')
		await pick('nearby')
		expect(burst()).toBeNull()
		await fixture.stop(true)
	})

	it('does not play for a pick the page puts back', async () => {
		const { fixture, burst, pick } = await render('revert-now')
		await pick('away')
		expect(burst()).toBeNull()
		await fixture.stop(true)
	})

	it('plays no second burst when a failed save puts the level back', async () => {
		const { fixture, burst, pick, checked } = await render('revert-later')
		await pick('away')
		fixture.appHost
			.querySelector('.hype-burst')
			?.dispatchEvent(new Event('animationend', { bubbles: true }))
		await new Promise((r) => setTimeout(r, 10))
		await tasksSettled()
		expect(checked()).toEqual(['home'])
		expect(burst()).toBeNull()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Reduced motion"
	it('does not play under reduced motion', async () => {
		vi.spyOn(window, 'matchMedia').mockImplementation(
			(query) =>
				({
					matches: query.includes('reduce'),
					media: query,
					addEventListener: () => {},
					removeEventListener: () => {},
				}) as unknown as MediaQueryList,
		)
		const { fixture, burst, pick } = await render('keep')
		await pick('away')
		expect(burst()).toBeNull()
		await fixture.stop(true)
	})
})
