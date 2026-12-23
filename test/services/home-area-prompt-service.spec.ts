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

		sut.navigated(true)

		expect(sut.isWanted).toBe(true)
		// Claimed at navigation, so nothing else interrupts ahead of it.
		expect(prompts.isHomeAreaPromptOpen).toBe(true)
	})

	it(`@spec ${SELECTOR} "Concert page does not ask": not wanted on a route that needs no home`, () => {
		const { sut, prompts } = setup()

		sut.navigated(false)

		expect(sut.isWanted).toBe(false)
		expect(prompts.isHomeAreaPromptOpen).toBe(false)
	})

	it('is not wanted for a person with a home', () => {
		const { sut } = setup(false)

		sut.navigated(true)

		expect(sut.isWanted).toBe(false)
	})

	it('releases the screen only once the prompt has closed', () => {
		const { sut, userStore, prompts } = setup()
		sut.navigated(true)

		userStore.needsHome = false
		expect(prompts.isHomeAreaPromptOpen).toBe(true)
		sut.closed()

		expect(prompts.isHomeAreaPromptOpen).toBe(false)
	})
})
