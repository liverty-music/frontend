import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestContainer } from '../../../test/helpers/create-container'
import ja from '../../locales/ja/translation.json'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { HookLinesValueConverter, TicketNameValueConverter } from './hook-lines'
import { QuestTicket } from './quest-ticket'

describe('QuestTicket', () => {
	const audio = { playPaper: vi.fn(), unlock: vi.fn() }
	let see: () => void = () => {}

	beforeEach(() => {
		vi.clearAllMocks()
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				public constructor(callback: IntersectionObserverCallback) {
					see = () =>
						callback(
							[{ intersectionRatio: 1 } as IntersectionObserverEntry],
							this as unknown as IntersectionObserver,
						)
				}
				public observe(): void {}
				public disconnect(): void {}
			},
		)
		// The ticket's faces: their stylesheet "loads" at once.
		vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
			queueMicrotask(() => (nodes[0] as Node).dispatchEvent(new Event('load')))
		})
		Object.defineProperty(document, 'fonts', {
			configurable: true,
			value: { load: async () => [] },
		})
	})

	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
		vi.useRealTimers()
	})

	function create(): { sut: QuestTicket; host: HTMLElement } {
		const host = document.createElement('quest-ticket')
		const container = createTestContainer(
			Registration.instance(INode, host),
			Registration.instance(IAnimationPreference, {
				enabled: true,
				reducedMotion: false,
			}),
			Registration.instance(IAudioEngine, audio),
			Registration.instance(IBottomSheetTracker, {
				openCount: 0,
				onChange: () => () => {},
			}),
			Registration.instance(IPromptCoordinator, {
				isHomeAreaPromptOpen: false,
				isCelebrationOpen: false,
				onChange: () => () => {},
			}),
		)
		return { sut: container.invoke(QuestTicket), host }
	}

	it('does not enter once it has left, though its drawing arrives after', async () => {
		const { sut, host } = create()
		const shown = vi.fn()
		host.addEventListener('quest-shown', shown)
		sut.arrival = 'next'

		sut.attached()
		see()
		sut.detaching()
		// The drawing and the faces arrive after it has gone.
		await vi.waitFor(() => expect(sut.art).not.toBe(''))
		await new Promise((done) => setTimeout(done, 200))

		expect(shown).not.toHaveBeenCalled()
		expect(audio.playPaper).not.toHaveBeenCalled()
		expect(sut.state).toBe('wait')
	})

	/** A replacement ticket whose flutter has just begun. */
	async function enterNext(): Promise<QuestTicket> {
		const { sut } = create()
		sut.arrival = 'next'
		sut.attached()
		await vi.waitFor(() => expect(sut.art).not.toBe(''))
		vi.useFakeTimers()
		see()
		vi.advanceTimersByTime(80)
		expect(sut.state).toBe('fly')
		return sut
	}

	it('is heard 820 ms into the flutter of a replacement ticket', async () => {
		await enterNext()

		vi.advanceTimersByTime(819)
		expect(audio.playPaper).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)

		expect(audio.playPaper.mock.calls).toEqual([['slide']])
	})

	it('is not heard once the replacement ticket has left', async () => {
		const sut = await enterNext()

		sut.detaching()
		vi.advanceTimersByTime(2000)

		expect(audio.playPaper).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "December"
	it('asks about next year in December', async () => {
		vi.useFakeTimers({ toFake: ['Date'] })
		vi.setSystemTime(new Date('2026-12-31T12:00:00+09:00'))

		const fixture = await createFixture
			.html('<quest-ticket kind="share-lineup"></quest-ticket>')
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng: 'ja',
						resources: { ja: { translation: ja } },
					}
				}),
				QuestTicket,
				HookLinesValueConverter,
				TicketNameValueConverter,
				Registration.instance(IAnimationPreference, {
					enabled: true,
					reducedMotion: false,
				}),
				Registration.instance(IAudioEngine, audio),
				Registration.instance(IBottomSheetTracker, {
					openCount: 0,
					onChange: () => () => {},
				}),
				Registration.instance(IPromptCoordinator, {
					isHomeAreaPromptOpen: false,
					isCelebrationOpen: false,
					onChange: () => () => {},
				}),
			)
			.build().started
		await tasksSettled()

		const lines = [...fixture.appHost.querySelectorAll('.s-hook > span')].map(
			(line) => line.textContent?.trim(),
		)
		expect(lines).toEqual(['2027年の', '参戦予定は？'])
	})
})
