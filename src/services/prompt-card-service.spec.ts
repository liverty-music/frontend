import { beforeEach, describe, expect, it } from 'vitest'

import { StorageKeys } from '../constants/storage-keys'

const state = {
	isAuthenticated: false,
	isCompleted: true,
	isOffered: false,
	isHomeAreaPromptOpen: false,
	isPostSignupSurfaceOpen: false,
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
			if (name.includes('Onboarding')) {
				return {
					get isCompleted() {
						return state.isCompleted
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
					get isPostSignupSurfaceOpen() {
						return state.isPostSignupSurfaceOpen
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
		state.isCompleted = true
		state.isOffered = false
		state.isHomeAreaPromptOpen = false
		state.isPostSignupSurfaceOpen = false
	})

	describe('which card', () => {
		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on the Timetable after onboarding"
		it('asks a guest who completed onboarding to sign up, on both screens', () => {
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBe('sign_up')
			expect(sut.cardFor('my_artists')).toBe('sign_up')
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Guest during onboarding on the Timetable"
		it('shows a guest during onboarding no card on the Timetable', () => {
			state.isCompleted = false
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
		it('asks a guest during onboarding to sign up on My Artists', () => {
			state.isCompleted = false
			const sut = new PromptCardService()

			expect(sut.cardFor('my_artists')).toBe('sign_up')
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Signed-in fan without the app installed"
		it('offers a signed-in fan who is offered installing the install card', () => {
			state.isAuthenticated = true
			state.isOffered = true
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBe('install')
			expect(sut.cardFor('my_artists')).toBe('install')
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Signed-in fan with the app installed"
		it('shows a signed-in fan who is not offered installing no card', () => {
			state.isAuthenticated = true
			state.isOffered = false
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBeNull()
			expect(sut.cardFor('my_artists')).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "The home area is asked first"
		it('shows no card while the home-area prompt is open', () => {
			state.isHomeAreaPromptOpen = true
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBeNull()

			state.isHomeAreaPromptOpen = false

			expect(sut.cardFor('timetable')).toBe('sign_up')
		})

		// The post-signup sheet has its own install step, so the install card
		// steps aside while it is open (guards against asking twice).
		it('shows no card while the post-signup sheet is open', () => {
			state.isAuthenticated = true
			state.isOffered = true
			state.isPostSignupSurfaceOpen = true
			const sut = new PromptCardService()

			expect(sut.cardFor('timetable')).toBeNull()

			state.isPostSignupSurfaceOpen = false

			expect(sut.cardFor('timetable')).toBe('install')
		})
	})

	describe('closing', () => {
		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a follow"
		it('keeps a closed card closed on the next visit', () => {
			const sut = new PromptCardService()
			sut.close('sign_up')

			expect(sut.cardFor('timetable')).toBeNull()
			expect(new PromptCardService().cardFor('timetable')).toBeNull()
			expect(localStorage.getItem(StorageKeys.promptCardsClosed)).toBe(
				'["sign_up"]',
			)
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a hype change"
		it('brings a closed card back once the fan follows or changes a hype level', () => {
			const sut = new PromptCardService()
			sut.close('sign_up')

			sut.rearm()

			expect(sut.cardFor('my_artists')).toBe('sign_up')
			expect(sut.cardFor('timetable')).toBe('sign_up')
			expect(localStorage.getItem(StorageKeys.promptCardsClosed)).toBeNull()
		})

		it('closes one card without closing the other', () => {
			state.isAuthenticated = true
			state.isOffered = true
			const sut = new PromptCardService()
			sut.close('sign_up')

			expect(sut.cardFor('timetable')).toBe('install')
		})

		it('treats an unreadable stored value as nothing closed', () => {
			localStorage.setItem(StorageKeys.promptCardsClosed, '{not json')

			expect(new PromptCardService().cardFor('timetable')).toBe('sign_up')
		})
	})

	// @spec components/infrastructure/fan/web/global/prompt-card "Scrolling does not repeat the event"
	it('claims the shown event once per visit to each screen', () => {
		const sut = new PromptCardService()

		expect(sut.claimShown('my_artists')).toBe(true)
		// The Tier view and back puts the card up again on the same visit.
		expect(sut.claimShown('my_artists')).toBe(false)
		expect(sut.claimShown('timetable')).toBe(true)
		sut.endVisit('my_artists')
		expect(sut.claimShown('my_artists')).toBe(true)
	})
})
