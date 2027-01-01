import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StorageKeys } from '../../../constants/storage-keys'
import { OpeningFilmChoice } from './opening-film-choice'

const SPEC = 'components/infrastructure/fan/web/route/welcome'

const kept = () => localStorage.getItem(StorageKeys.welcomeOpeningFilm)
const keep = (film: string) =>
	localStorage.setItem(StorageKeys.welcomeOpeningFilm, film)
/** A visit to Welcome on this device. */
const visit = (named: string | null = null) =>
	new OpeningFilmChoice().choose(named)

describe('the choice of the opening film', () => {
	beforeEach(() => localStorage.clear())
	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	it(`@spec ${SPEC} "First visit"`, () => {
		const { film, assigned } = visit()
		expect(['beam', 'signal']).toContain(film)
		expect(assigned).toBe(true)
		expect(kept()).toBe(film)
	})

	it(`@spec ${SPEC} "Equal shares"`, () => {
		// Evenly spread random numbers, so that the result is the same each time.
		let device = 0
		vi.spyOn(Math, 'random').mockImplementation(() => device++ / 10_000)
		const films = Array.from({ length: 10_000 }, () => {
			localStorage.clear()
			return visit().film
		})
		const beam = films.filter((film) => film === 'beam').length
		expect(beam).toBeGreaterThanOrEqual(4800)
		expect(beam).toBeLessThanOrEqual(5200)
		expect(films.filter((film) => film === 'signal')).toHaveLength(
			10_000 - beam,
		)
	})

	it(`@spec ${SPEC} "Later visit"`, () => {
		for (const film of ['beam', 'signal']) {
			keep(film)
			for (const random of [0, 0.999]) {
				vi.spyOn(Math, 'random').mockReturnValue(random)
				expect(visit()).toEqual({ assigned: true, film })
			}
		}
	})

	it(`@spec ${SPEC} "The device keeps nothing"`, () => {
		const refuse = () => {
			throw new DOMException('denied', 'SecurityError')
		}
		vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse })
		const random = vi.spyOn(Math, 'random').mockReturnValue(0)
		const choice = new OpeningFilmChoice()
		const first = choice.choose(null)
		expect(first).toEqual({ assigned: true, film: 'beam' })
		// The guest comes back to Welcome without loading the app again.
		random.mockReturnValue(0.999)
		expect(choice.choose('warp').film).toBe('warp')
		expect(choice.choose(null)).toEqual(first)
	})

	it(`@spec ${SPEC} "A named film"`, () => {
		keep('beam')
		expect(visit('warp')).toEqual({ assigned: false, film: 'warp' })
		expect(visit()).toEqual({ assigned: true, film: 'beam' })
	})

	it(`@spec ${SPEC} "A named film on a new device"`, () => {
		expect(visit('signal')).toEqual({ assigned: false, film: 'signal' })
		expect(kept()).toBeNull()
	})

	it(`@spec ${SPEC} "An unknown name"`, () => {
		keep('beam')
		for (const name of ['disco', '', 'BEAM', 'toString']) {
			expect(visit(name)).toEqual({ assigned: true, film: 'beam' })
		}
	})

	it('assigns a film again when the device keeps something else', () => {
		keep('horizon')
		vi.spyOn(Math, 'random').mockReturnValue(0.7)
		expect(visit()).toEqual({ assigned: true, film: 'signal' })
		expect(kept()).toBe('signal')
	})
})
