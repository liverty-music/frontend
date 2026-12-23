import { DI, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ILocalStorage } from '../../src/adapter/storage/local-storage'
import { CelebrationOverlay } from '../../src/components/celebration-overlay/celebration-overlay'
import { IPromptCoordinator } from '../../src/services/prompt-coordinator'
import { createMockLocalStorage } from '../helpers/mock-local-storage'

describe('CelebrationOverlay', () => {
	let sut: CelebrationOverlay
	let output: HTMLElement
	let prompts: IPromptCoordinator
	let onDismiss: ReturnType<typeof vi.fn>
	let onDismissed: ReturnType<typeof vi.fn>
	let onOpen: ReturnType<typeof vi.fn>

	beforeEach(() => {
		// jsdom does not provide matchMedia — stub it to return no-preference by default
		window.matchMedia = vi
			.fn()
			.mockReturnValue({ matches: false, addEventListener: vi.fn() } as never)
		output = document.createElement('output')

		const container = DI.createContainer()
		sut = container.get(CelebrationOverlay)
		prompts = container.get(IPromptCoordinator)
		sut.outputEl = output

		onDismissed = vi.fn()
		onDismiss = vi.fn()
		onOpen = vi.fn()
		sut.onDismiss = onDismiss
		sut.onDismissed = onDismissed
		sut.onOpen = onOpen
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('reports itself open while it is on the screen', () => {
		sut.attached()

		expect(prompts.isCelebrationOpen).toBe(true)
		expect(onOpen).toHaveBeenCalledOnce()
	})

	it('asks to be taken away once, however often it is tapped', () => {
		sut.attached()

		sut.onTap()
		sut.onTap()

		expect(onDismiss).toHaveBeenCalledOnce()
		expect(onDismissed).not.toHaveBeenCalled()
	})

	it('after a tap, leaves once its fade has ended', async () => {
		let finish!: () => void
		const finished = new Promise<void>((resolve) => {
			finish = resolve
		})
		output.getAnimations = () => [{ finished }] as unknown as Animation[]
		sut.attached()
		sut.onTap()

		const leaving = sut.detaching()

		expect(output.dataset.state).toBe('exiting')
		expect(onDismissed).not.toHaveBeenCalled()
		expect(prompts.isCelebrationOpen).toBe(true)
		finish()
		await leaving
		expect(onDismissed).toHaveBeenCalledOnce()
		expect(prompts.isCelebrationOpen).toBe(false)
	})

	it('goes at once, dismissing nothing, when the fan leaves the screen', () => {
		sut.attached()

		expect(sut.detaching()).toBeUndefined()

		expect(onDismissed).not.toHaveBeenCalled()
		expect(prompts.isCelebrationOpen).toBe(false)
	})

	describe('post-signup effects', () => {
		let oscillators: number
		let vibrate: ReturnType<typeof vi.fn>

		/** A Web Audio stand-in that counts the voices the engine starts. */
		class FakeAudioContext {
			public state = 'running'
			public currentTime = 0
			public destination = {}
			private param() {
				return {
					value: 0,
					setValueAtTime: vi.fn(),
					linearRampToValueAtTime: vi.fn(),
					exponentialRampToValueAtTime: vi.fn(),
				}
			}
			private node() {
				return { connect: vi.fn(), disconnect: vi.fn() }
			}
			public createGain() {
				return { ...this.node(), gain: this.param() }
			}
			public createBiquadFilter() {
				return {
					...this.node(),
					type: '',
					Q: this.param(),
					frequency: this.param(),
				}
			}
			public createOscillator() {
				oscillators += 1
				return {
					...this.node(),
					type: '',
					frequency: this.param(),
					detune: this.param(),
					start: vi.fn(),
					stop: vi.fn(),
					onended: null,
				}
			}
			public sampleRate = 48_000
			public createStereoPanner() {
				return { ...this.node(), pan: this.param() }
			}
			public createConvolver() {
				return { ...this.node(), buffer: null }
			}
			public createDynamicsCompressor() {
				return {
					...this.node(),
					threshold: this.param(),
					ratio: this.param(),
					attack: this.param(),
					release: this.param(),
				}
			}
			public createDelay() {
				return { ...this.node(), delayTime: this.param() }
			}
			public createBuffer(channels: number, length: number) {
				const data = Array.from(
					{ length: channels },
					() => new Float32Array(length),
				)
				return { getChannelData: (c: number) => data[c] }
			}
			public createBufferSource() {
				return { ...this.node(), buffer: null, start: vi.fn(), stop: vi.fn() }
			}
			public resume() {
				return Promise.resolve()
			}
		}

		function build(opts: { muted?: boolean; activated?: boolean } = {}) {
			const container = DI.createContainer()
			container.register(
				Registration.instance(
					ILocalStorage,
					createMockLocalStorage(opts.muted ? { 'sound.muted': '1' } : {}),
				),
			)
			Object.defineProperty(navigator, 'userActivation', {
				configurable: true,
				value: { hasBeenActive: opts.activated ?? true, isActive: false },
			})
			const overlay = container.get(CelebrationOverlay)
			overlay.confetti = true
			return overlay
		}

		beforeEach(() => {
			oscillators = 0
			vibrate = vi.fn()
			Object.defineProperty(navigator, 'vibrate', {
				configurable: true,
				value: vibrate,
			})
			;(window as unknown as { AudioContext: unknown }).AudioContext =
				FakeAudioContext
		})

		afterEach(() => {
			delete (navigator as unknown as Record<string, unknown>).userActivation
			delete (navigator as unknown as Record<string, unknown>).vibrate
		})

		// @spec components/infrastructure/fan/web/global/celebration-overlay "Post-signup confetti, sound and vibration"
		it('bursts confetti, plays the celebration and vibrates once', () => {
			const overlay = build()

			overlay.attached()

			expect(overlay.pieces).toHaveLength(40)
			expect(oscillators).toBeGreaterThan(0)
			expect(vibrate).toHaveBeenCalledTimes(1)
			void overlay.detaching()
		})

		it('varies the size, spin and speed of the pieces and starts them at the centre', () => {
			const overlay = build()
			overlay.attached()

			const values = (key: 'size' | 'spin' | 'duration' | 'dx') =>
				new Set(overlay.pieces.map((p) => p[key]))
			expect(values('size').size).toBeGreaterThan(1)
			expect(values('spin').size).toBeGreaterThan(1)
			expect(values('duration').size).toBeGreaterThan(1)
			// Each piece flies its own way from the centre.
			expect(values('dx').size).toBeGreaterThan(1)
			expect(new Set(overlay.pieces.map((p) => p.shape))).toEqual(
				new Set(['square', 'circle', 'strip']),
			)
			void overlay.detaching()
		})

		// @spec components/infrastructure/fan/web/global/celebration-overlay "Muted sound"
		it('plays no sound when muted, while the confetti still bursts', () => {
			const overlay = build({ muted: true })

			overlay.attached()

			expect(oscillators).toBe(0)
			expect(overlay.pieces).toHaveLength(40)
			void overlay.detaching()
		})

		// @spec components/infrastructure/fan/web/global/celebration-overlay "Reduced motion preference"
		it('shows no confetti and does not vibrate with reduced motion; the sound still plays', () => {
			window.matchMedia = vi
				.fn()
				.mockReturnValue({ matches: true, addEventListener: vi.fn() } as never)
			const overlay = build()

			overlay.attached()

			expect(overlay.pieces).toHaveLength(0)
			expect(vibrate).not.toHaveBeenCalled()
			expect(oscillators).toBeGreaterThan(0)
		})

		// @spec components/infrastructure/fan/web/global/celebration-overlay "No sound or vibration before the fan has touched the page"
		it('keeps the burst but no sound or vibration before the fan has touched the page', () => {
			const overlay = build({ activated: false })

			overlay.attached()

			expect(overlay.pieces).toHaveLength(40)
			expect(oscillators).toBe(0)
			expect(vibrate).not.toHaveBeenCalled()
			void overlay.detaching()
		})

		it('runs no effect on the light tier', () => {
			const overlay = build()
			overlay.confetti = false

			overlay.attached()

			expect(overlay.pieces).toHaveLength(0)
			expect(oscillators).toBe(0)
			expect(vibrate).not.toHaveBeenCalled()
			void overlay.detaching()
		})
	})
})
