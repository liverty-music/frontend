import { beforeEach, describe, expect, it } from 'vitest'

import { StorageKeys } from '../constants/storage-keys'

const state = {
	isAuthenticated: false,
	isOffered: false,
	isHomeAreaPromptOpen: false,
}

import { vi } from 'vitest'

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token) => {
			const name = String(token)
			if (name.includes('Auth')) {
				return {
					get isAuthenticated() {
						return state.isAuthenticated
					},
				}
			}
			if (name.includes('PwaInstall')) {
				return {
					get isOfferedInstalling() {
						return state.isOffered
					},
				}
			}
			if (name.includes('PromptCoordinator')) {
				return {
					get isHomeAreaPromptOpen() {
						return state.isHomeAreaPromptOpen
					},
				}
			}
			return {}
		}),
	}
})

import { PromptCardService } from './prompt-card-service'

describe('PromptCardService', () => {
	beforeEach(() => {
		localStorage.clear()
		state.isAuthenticated = false
		state.isOffered = false
		state.isHomeAreaPromptOpen = false
	})

	describe('which card', () => {
		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
		it('asks a guest to sign up', () => {
			const sut = new PromptCardService()

			expect(sut.cardFor()).toBe('sign_up')
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Signed-in fan without the app installed"
		// @spec components/infrastructure/fan/web/global/prompt-card "Right after sign-up"
		it('offers a signed-in fan who is offered installing the install card', () => {
			state.isAuthenticated = true
			state.isOffered = true
			const sut = new PromptCardService()

			expect(sut.cardFor()).toBe('install')
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Signed-in fan with the app installed"
		it('shows a signed-in fan who is not offered installing no card', () => {
			state.isAuthenticated = true
			state.isOffered = false
			const sut = new PromptCardService()

			expect(sut.cardFor()).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "The home area is asked first"
		it('shows no card while the home-area prompt is open', () => {
			state.isHomeAreaPromptOpen = true
			const sut = new PromptCardService()

			expect(sut.cardFor()).toBeNull()

			state.isHomeAreaPromptOpen = false

			expect(sut.cardFor()).toBe('sign_up')
		})
	})

	describe('closing', () => {
		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a follow"
		it('keeps a closed card closed on the next visit', () => {
			const sut = new PromptCardService()
			sut.close('sign_up')

			expect(sut.cardFor()).toBeNull()
			expect(new PromptCardService().cardFor()).toBeNull()
			expect(localStorage.getItem(StorageKeys.promptCardsClosed)).toBe(
				'["sign_up"]',
			)
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a hype change"
		it('brings a closed card back once the fan follows or changes a hype level', () => {
			const sut = new PromptCardService()
			sut.close('sign_up')

			sut.rearm()

			expect(sut.cardFor()).toBe('sign_up')
			expect(localStorage.getItem(StorageKeys.promptCardsClosed)).toBeNull()
		})

		it('closes one card without closing the other', () => {
			state.isAuthenticated = true
			state.isOffered = true
			const sut = new PromptCardService()
			sut.close('sign_up')

			expect(sut.cardFor()).toBe('install')
		})

		it('treats an unreadable stored value as nothing closed', () => {
			localStorage.setItem(StorageKeys.promptCardsClosed, '{not json')

			expect(new PromptCardService().cardFor()).toBe('sign_up')
		})
	})

	// @spec components/infrastructure/fan/web/global/prompt-card "Scrolling does not repeat the event"
	it('claims the shown event once per visit', () => {
		const sut = new PromptCardService()

		expect(sut.claimShown()).toBe(true)
		// The Tier view and back puts the card up again on the same visit.
		expect(sut.claimShown()).toBe(false)
		sut.endVisit()
		expect(sut.claimShown()).toBe(true)
	})
})
