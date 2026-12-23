import { Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { StageSetupGuide } from '../../src/components/stage-setup-guide/stage-setup-guide'
import { IAudioEngine } from '../../src/services/audio-engine'
import { IHapticService } from '../../src/services/haptic-service'
import { IPwaInstallService } from '../../src/services/pwa-install-service'
import { createTestContainer } from '../helpers/create-container'

describe('StageSetupGuide', () => {
	let pwa: {
		isIos: boolean
		guidePlacement: string | null
		confirmInstalled: ReturnType<typeof vi.fn>
		closeGuide: ReturnType<typeof vi.fn>
	}
	let audio: {
		unlock: ReturnType<typeof vi.fn>
		playTap: ReturnType<typeof vi.fn>
	}
	let haptic: { tap: ReturnType<typeof vi.fn> }

	function create(): StageSetupGuide {
		const container = createTestContainer(
			Registration.instance(IPwaInstallService, pwa),
			Registration.instance(IAudioEngine, audio),
			Registration.instance(IHapticService, haptic),
		)
		return container.invoke(StageSetupGuide)
	}

	beforeEach(() => {
		pwa = {
			isIos: true,
			guidePlacement: 'settings',
			confirmInstalled: vi.fn(),
			closeGuide: vi.fn(),
		}
		audio = { unlock: vi.fn(), playTap: vi.fn() }
		haptic = { tap: vi.fn() }
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "Going through the guide on iPhone"
	it('lights the lights one by one while the counter goes 1/3, 2/3, 3/3', () => {
		const sut = create()
		const read = () => [0, 1, 2].map((i) => sut.lightState(i))

		expect(sut.shownStep).toBe(1)
		expect(read()).toEqual(['current', 'off', 'off'])

		sut.next()
		expect(sut.shownStep).toBe(2)
		expect(read()).toEqual(['on', 'current', 'off'])

		sut.next()
		expect(sut.shownStep).toBe(3)
		expect(sut.isLastStep).toBe(true)
		expect(read()).toEqual(['on', 'on', 'current'])
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "Going through the guide on iPhone"
	it('records the install, lights the last light and keeps the counter at 3/3 on 「追加したよ」', () => {
		const sut = create()
		sut.next()
		sut.next()
		sut.onLightSettled(2)

		sut.done()

		expect(pwa.confirmInstalled).toHaveBeenCalledTimes(1)
		expect([0, 1, 2].map((i) => sut.lightState(i))).toEqual(['on', 'on', 'on'])
		expect(sut.shownStep).toBe(3)
	})

	it("plays the tap sound and the haptic tick on every press, at the fan's settings", () => {
		const sut = create()

		sut.next()
		sut.next()
		sut.onLightSettled(2)
		sut.done()

		expect(audio.unlock).toHaveBeenCalledTimes(3)
		expect(audio.playTap).toHaveBeenCalledTimes(3)
		expect(haptic.tap).toHaveBeenCalledTimes(3)
	})

	// A double tap on 「次へ」 at step 2 lands on 「追加したよ」, which takes its place.
	it('ignores 「追加したよ」 until the last light has settled', () => {
		const sut = create()
		sut.next()
		sut.next()

		sut.done()

		expect(pwa.confirmInstalled).not.toHaveBeenCalled()
		expect(sut.settled).toBe(false)

		sut.onLightSettled(1)
		expect(sut.settled).toBe(false)
		sut.onLightSettled(2)
		sut.done()
		expect(pwa.confirmInstalled).toHaveBeenCalledTimes(1)
	})

	// @spec components/infrastructure/fan/web/global/home-screen-install "Closing the guide early"
	it('records nothing when it is closed on step 2', () => {
		const sut = create()
		sut.next()

		sut.close()

		expect(pwa.closeGuide).toHaveBeenCalledTimes(1)
		expect(pwa.confirmInstalled).not.toHaveBeenCalled()
	})

	it('flares the light being lit until its flare ends', () => {
		const sut = create()

		sut.next()
		expect(sut.flaring).toBe(0)

		sut.onFlareEnd(1)
		expect(sut.flaring).toBe(0)
		sut.onFlareEnd(0)
		expect(sut.flaring).toBe(-1)
	})

	it('starts again at the first step each time it opens', () => {
		const sut = create()
		sut.next()
		sut.next()

		// The sheet opens again: the watch handler of the open state.
		;(sut as unknown as { isOpenChanged(open: boolean): void }).isOpenChanged(
			true,
		)

		expect(sut.shownStep).toBe(1)
		expect(sut.flaring).toBe(-1)
	})

	describe('the steps by platform', () => {
		it('names the share button on iOS and the menu on other browsers', () => {
			expect(create().stepKey).toBe('stageSetup.ios.step1')

			pwa.isIos = false
			expect(create().stepKey).toBe('stageSetup.other.step1')
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "The 開演準備 guide"
		it("points the first step's arrow at the bottom toolbar on iPhone and the top on iPad", () => {
			const ua = vi.spyOn(navigator, 'userAgent', 'get')

			ua.mockReturnValue(
				'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
			)
			expect(create().arrowEdge).toBe('bottom')

			ua.mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
			expect(create().arrowEdge).toBe('top')

			ua.mockRestore()
		})

		it('shows the arrow only on the first step, and only on iOS', () => {
			const sut = create()
			sut.next()
			expect(sut.arrowEdge).toBeNull()

			pwa.isIos = false
			expect(create().arrowEdge).toBeNull()
		})
	})
})
