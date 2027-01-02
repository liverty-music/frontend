import { IEventAggregator, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { HomeAreaPrompt } from '../../src/components/home-area-prompt/home-area-prompt'
import { HomeAreaSelector } from '../../src/components/home-area-selector/home-area-selector'
import { IHomeAreaPromptService } from '../../src/services/home-area-prompt-service'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockEventAggregator } from '../helpers/mock-snack'

describe('HomeAreaPrompt', () => {
	// @spec components/infrastructure/fan/web/global/error-messages "An action fails after its sheet was closed"
	it('tells in a snack a save that fails after the prompt closed', async () => {
		let fail!: (err: Error) => void
		const saveHome = () =>
			new Promise<void>((_, reject) => {
				fail = reject
			})
		const wanted = { isWanted: true, spot: {}, closed: vi.fn() }
		const ea = createMockEventAggregator()
		const container = createTestContainer(
			Registration.instance(IEventAggregator, ea),
			Registration.instance(IHomeAreaPromptService, wanted),
			Registration.instance(IUserStore, { currentHome: null, saveHome }),
		)
		container.register(HomeAreaPrompt, HomeAreaSelector)
		const sut = container.get(HomeAreaPrompt)
		const selector = container.get(HomeAreaSelector)
		selector.onHomeSelected = (code) => sut.choose(code)
		sut.selector = selector
		const dialog = document.createElement('dialog')
		dialog.showModal = () => dialog.setAttribute('open', '')
		dialog.close = () => dialog.removeAttribute('open')
		sut.dialog = dialog
		sut.sync()
		expect(dialog.open).toBe(true)

		const saving = selector.selectPrefecture('JP-13')
		// The browser's back leaves the screen that asked.
		wanted.isWanted = false
		sut.sync()
		expect(dialog.open).toBe(false)
		fail(new Error('unavailable'))
		await saving

		expect(selector.failure).toBeNull()
		expect(ea.published.map((snack) => snack.message)).toEqual([
			'homeAreaSelector.saveFailed',
		])
	})
})
