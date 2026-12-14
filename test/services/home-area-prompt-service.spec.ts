import { DI, Registration } from 'aurelia'
import { describe, expect, it } from 'vitest'
import { IHomeAreaPromptService } from '../../src/services/home-area-prompt-service'
import { IPromptCoordinator } from '../../src/services/prompt-coordinator'
import { IUserStore } from '../../src/services/user-store'

const SELECTOR = 'components/infrastructure/fan/web/global/home-area-selector'

function setup(needsHome = true) {
	const userStore = { needsHome }
	const prompts = { isHomeAreaPromptOpen: false }
	const container = DI.createContainer()
	container.register(
		Registration.instance(IUserStore, userStore),
		Registration.instance(IPromptCoordinator, prompts),
	)
	const sut = container.get(IHomeAreaPromptService)
	return { sut, userStore, prompts }
}

describe('HomeAreaPromptService', () => {
	it('is wanted on a route that needs a home, for a person without one', () => {
		const { sut, prompts } = setup()

		sut.navigated('timetable')

		expect(sut.isWanted).toBe(true)
		// Claimed at navigation, so nothing else interrupts ahead of it.
		expect(prompts.isHomeAreaPromptOpen).toBe(true)
	})

	it('is not wanted on a route that needs none, as the concert page', () => {
		const { sut, prompts } = setup()

		sut.navigated(null)

		expect(sut.isWanted).toBe(false)
		expect(prompts.isHomeAreaPromptOpen).toBe(false)
	})

	it('is not wanted for a person with a home', () => {
		const { sut } = setup(false)

		sut.navigated('my-artists')

		expect(sut.isWanted).toBe(false)
	})

	it(`@spec ${SELECTOR} "Guest after onboarding closes the sheet": later lasts until the next navigation`, () => {
		const { sut, prompts } = setup()
		sut.navigated('my-artists')

		sut.later()
		expect(sut.isWanted).toBe(false)
		sut.closed()
		expect(prompts.isHomeAreaPromptOpen).toBe(false)

		sut.navigated('timetable')
		expect(sut.isWanted).toBe(true)
	})

	it('releases the screen only once the prompt has closed', () => {
		const { sut, userStore, prompts } = setup()
		sut.navigated('timetable')

		userStore.needsHome = false
		expect(prompts.isHomeAreaPromptOpen).toBe(true)
		sut.closed()

		expect(prompts.isHomeAreaPromptOpen).toBe(false)
	})
})
