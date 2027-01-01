import { INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { artistHue } from '../../src/adapter/view/artist-colors'
import type { SpriteRequest } from '../../src/components/artist-bubbles/sprite-paint'
import type { SpriteResult } from '../../src/components/artist-bubbles/sprite-worker'
import type { Artist } from '../../src/entities/artist'
import { createTestContainer } from '../helpers/create-container'
import { FakeAudioContext } from '../helpers/fake-audio-context'

// Mock Matter.js to avoid loading the actual physics engine
vi.mock('matter-js', () => ({
	default: {
		Engine: {
			create: vi.fn(() => ({ world: {} })),
			update: vi.fn(),
			clear: vi.fn(),
		},
		Composite: {
			add: vi.fn(),
			remove: vi.fn(),
			clear: vi.fn(),
		},
		Bodies: {
			circle: vi.fn(() => ({
				position: { x: 100, y: 100 },
				collisionFilter: {},
			})),
			rectangle: vi.fn(() => ({
				position: { x: 0, y: 0 },
			})),
		},
		Body: {
			applyForce: vi.fn(),
			setPosition: vi.fn(),
			setVelocity: vi.fn(),
		},
	},
}))

// Import after mocking
const { driftOffset } =
	await import('../../src/components/artist-bubbles/drift')
const { ArtistBubbles } =
	await import('../../src/components/artist-bubbles/artist-bubbles')
const { fieldLayout } =
	await import('../../src/components/artist-bubbles/field-layout')
const { BubbleSprites } =
	await import('../../src/components/artist-bubbles/bubble-sprites')

/** A sprite worker double that answers only when the test says so. */
class FakeSpriteWorker {
	public posted: SpriteRequest[][] = []
	public answered = 0
	public onmessage: ((e: MessageEvent<SpriteResult[]>) => void) | null = null
	public onerror: (() => void) | null = null
	public onmessageerror: (() => void) | null = null
	public readonly terminate = vi.fn()

	postMessage(batch: SpriteRequest[]): void {
		this.posted.push(batch)
	}

	/** Answer every request not answered yet; returns the bitmaps sent. */
	answerAll(): { close: ReturnType<typeof vi.fn> }[] {
		const requests = this.posted.flat().slice(this.answered)
		this.answered += requests.length
		const half = (r: SpriteRequest) =>
			r.kind === 'label' ? r.radius : r.radius * 1.6
		const bitmaps = requests.map((r) => ({
			close: vi.fn(),
			width: Math.ceil(half(r) * 2 * r.dpr),
		}))
		this.onmessage?.({
			data: requests.map((r, i) => ({
				key: r.key,
				gen: r.gen,
				half: half(r),
				bitmap: bitmaps[i] as unknown as ImageBitmap,
			})),
		} as MessageEvent<SpriteResult[]>)
		return bitmaps
	}
}

/**
 * Give the canvas sprites painted by a worker double, which never answers on
 * its own (jsdom has no Worker or canvas 2D).
 */
function installSprites(
	sut: InstanceType<typeof ArtistBubbles>,
): FakeSpriteWorker {
	const worker = new FakeSpriteWorker()
	;(sut as any).sprites = new BubbleSprites({
		createWorker: () => worker as unknown as Worker,
		createCanvas: () =>
			({ getContext: () => null }) as unknown as HTMLCanvasElement,
	})
	;(sut as any).sprites.start()
	return worker
}

function setVisibility(state: DocumentVisibilityState): void {
	Object.defineProperty(document, 'visibilityState', {
		configurable: true,
		get: () => state,
	})
}

function makeArtist(id: string, name: string): Artist {
	return { id, name, mbid: '' }
}

function createMockCanvasContext(): CanvasRenderingContext2D {
	return {
		clearRect: vi.fn(),
		fillRect: vi.fn(),
		save: vi.fn(),
		restore: vi.fn(),
		beginPath: vi.fn(),
		arc: vi.fn(),
		fill: vi.fn(),
		stroke: vi.fn(),
		clip: vi.fn(),
		fillText: vi.fn(),
		drawImage: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		setTransform: vi.fn(),
		setLineDash: vi.fn(),
		translate: vi.fn(),
		scale: vi.fn(),
		measureText: vi.fn((t: string) => ({ width: [...t].length * 8 })),
		createRadialGradient: vi.fn(() => ({
			addColorStop: vi.fn(),
		})),
		createLinearGradient: vi.fn(() => ({
			addColorStop: vi.fn(),
		})),
		globalAlpha: 1,
		fillStyle: '',
		strokeStyle: '',
		lineWidth: 1,
		font: '',
		textAlign: 'center',
		textBaseline: 'middle',
	} as unknown as CanvasRenderingContext2D
}

describe('ArtistBubbles', () => {
	let sut: InstanceType<typeof ArtistBubbles>
	let mockElement: HTMLElement
	let mockCanvas: HTMLCanvasElement
	let mockCtx: CanvasRenderingContext2D
	let dispatchedEvents: CustomEvent[]

	beforeEach(() => {
		vi.useFakeTimers()
		dispatchedEvents = []
		mockCtx = createMockCanvasContext()

		mockCanvas = {
			getContext: vi.fn(() => mockCtx),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			getBoundingClientRect: vi.fn(() => ({
				width: 400,
				height: 600,
				top: 0,
				left: 0,
			})),
			width: 400,
			height: 600,
			style: { width: '400px', height: '600px' },
		} as unknown as HTMLCanvasElement

		// A real element, so the field reads its custom properties as the page
		// sets them; only its size and its events are stubbed.
		mockElement = document.createElement('div')
		mockElement.getBoundingClientRect = vi.fn(
			() => ({ width: 400, height: 600, top: 0, left: 0 }) as DOMRect,
		)
		mockElement.dispatchEvent = vi.fn((event: Event) => {
			dispatchedEvents.push(event as CustomEvent)
			return true
		})

		const container = createTestContainer(
			Registration.instance(INode, mockElement),
		)
		container.register(ArtistBubbles)
		sut = container.get(ArtistBubbles)

		// Wire up the canvas ref (normally Aurelia template binding does this)
		;(sut as any).canvas = mockCanvas
		// Animation off, so a bubble is drawn at its body's place; "the drift at
		// rest" turns it on.
		;(sut as any).animation.enabled = false
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	describe('bindable defaults', () => {
		it('should initialize with default bindable values', () => {
			expect(sut.followedCount).toBe(0)
			expect(sut.artists).toEqual([])
		})
	})

	describe('artistsChanged', () => {
		it('should not add bubbles if not yet attached (no ctx)', () => {
			// ctx is not set until attached() is called
			const addBubblesSpy = vi.spyOn((sut as any).physics, 'addBubbles')
			sut.artistsChanged([makeArtist('a1', 'Artist')])

			expect(addBubblesSpy).not.toHaveBeenCalled()
		})

		it('should add bubbles to physics when ctx is available', async () => {
			// Simulate attached
			await sut.attached()
			const addBubblesSpy = vi.spyOn((sut as any).physics, 'addBubbles')

			const artists = [makeArtist('a1', 'Artist')]
			sut.artistsChanged(artists)

			// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
			// Artists arriving before any ghost is drawn are the first field of
			// the visit: they bleed in.
			expect(addBubblesSpy).toHaveBeenCalledWith(
				[
					expect.objectContaining({
						artist: artists[0],
						radius: expect.any(Number),
					}),
				],
				{ entrance: true },
			)
		})
	})

	describe('a first field that starts with artists', () => {
		const entrances = () =>
			((sut as any).physics.getBubbles() as { entrance?: unknown }[]).map(
				(b) => b.entrance !== undefined,
			)

		// @spec components/infrastructure/fan/web/route/discovery "First field starts with artists"
		it('bleeds in', async () => {
			sut.firstDisplay = true
			sut.artists = [makeArtist('a1', 'One'), makeArtist('a2', 'Two')]

			await sut.attached()

			expect(entrances()).toEqual([true, true])
		})

		// The start-up load has answered for some seeds only.
		it('bleeds in whole when part of it is still ghosts', async () => {
			sut.firstDisplay = true
			sut.artists = [
				makeArtist('a1', 'One'),
				makeArtist('a2', 'Two'),
				{ id: '__ghost__2', name: '', mbid: '', isGhost: true as const },
			]

			await sut.attached()

			expect(entrances()).toEqual([true, true])
		})
	})

	describe('ghosts that arrive while the physics engine loads', () => {
		it('bleed in, as the first field of the visit', async () => {
			const ghosts = [1, 2, 3].map((i) => ({
				id: `__ghost__${i}`,
				name: '',
				mbid: '',
				isGhost: true as const,
			}))
			// No ghost is there when Discovery attaches; they arrive while the
			// engine loads, when `artistsChanged` still ignores them.
			vi.spyOn(sut as any, 'initPhysics').mockImplementation(async () => {
				sut.artists = ghosts
			})
			const addBubblesSpy = vi.spyOn((sut as any).physics, 'addBubbles')

			await sut.attached()

			// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
			expect(addBubblesSpy).toHaveBeenLastCalledWith(
				expect.arrayContaining([
					expect.objectContaining({ artist: ghosts[0] }),
				]),
				{ entrance: true },
			)
			expect((sut as any).fieldDrawn).toBe(true)
		})
	})

	describe('attached', () => {
		it('should get 2D context from canvas', async () => {
			await sut.attached()

			expect(mockCanvas.getContext).toHaveBeenCalledWith('2d')
		})

		it('should register event listeners on canvas', async () => {
			await sut.attached()

			expect(mockCanvas.addEventListener).toHaveBeenCalledWith(
				'pointerdown',
				expect.any(Function),
			)
			expect(mockCanvas.addEventListener).toHaveBeenCalledWith(
				'focusin',
				expect.any(Function),
			)
		})

		it('should add initial artists to physics', async () => {
			const addBubblesSpy = vi.spyOn((sut as any).physics, 'addBubbles')
			sut.artists = [makeArtist('a1', 'Initial')]

			await sut.attached()

			// @spec components/infrastructure/fan/web/route/discovery "Re-entry"
			// Artists already there on a field shown before are a cached field:
			// shown in place, with no entrance.
			expect(addBubblesSpy).toHaveBeenCalledWith(
				[
					expect.objectContaining({
						artist: sut.artists[0],
						radius: expect.any(Number),
					}),
				],
				{ entrance: false },
			)
		})
	})

	describe('following its own size', () => {
		it('re-lays the canvas out and keeps the bubbles inside when the field gets shorter', async () => {
			let report: () => void = () => {}
			const observed: Element[] = []
			const Original = globalThis.ResizeObserver
			globalThis.ResizeObserver = class {
				constructor(callback: () => void) {
					report = callback
				}
				observe(el: Element) {
					observed.push(el)
				}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver
			try {
				await sut.attached()
				expect(observed).toContain(mockElement)
				const keepInside = vi.spyOn((sut as any).physics, 'keepBubblesInside')

				// A row above the field appears: the field is 40px shorter.
				;(
					mockElement.getBoundingClientRect as ReturnType<typeof vi.fn>
				).mockReturnValue({ width: 400, height: 560, top: 0, left: 0 })
				report()
				await vi.advanceTimersByTimeAsync(200)

				expect(mockCanvas.style.height).toBe('560px')
				expect(keepInside).toHaveBeenCalled()
			} finally {
				globalThis.ResizeObserver = Original
			}
		})
	})

	describe('detaching', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Tab deactivation"
		it('should remove event listeners and destroy physics', async () => {
			await sut.attached()
			const destroySpy = vi.spyOn((sut as any).physics, 'destroy')

			sut.detaching()

			expect(mockCanvas.removeEventListener).toHaveBeenCalledWith(
				'pointerdown',
				expect.any(Function),
			)
			expect(destroySpy).toHaveBeenCalled()
		})
	})

	describe('pause / resume', () => {
		it('should set paused state and cancel animation frame', async () => {
			await sut.attached()
			const cancelSpy = vi.spyOn(globalThis, 'cancelAnimationFrame')

			sut.pause()

			expect(cancelSpy).toHaveBeenCalled()
		})

		it('should be idempotent when already paused', async () => {
			await sut.attached()
			sut.pause()

			const cancelSpy = vi.spyOn(globalThis, 'cancelAnimationFrame')
			sut.pause() // second call

			expect(cancelSpy).not.toHaveBeenCalled()
		})

		it('should restart animation loop on resume', async () => {
			await sut.attached()
			sut.pause()

			const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame')
			sut.resume()

			expect(rafSpy).toHaveBeenCalled()
		})

		it('should be idempotent when not paused', async () => {
			await sut.attached()

			const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame')
			const callsBefore = rafSpy.mock.calls.length
			sut.resume()

			// resume should not add additional requestAnimationFrame calls
			expect(rafSpy.mock.calls.length).toBe(callsBefore)
		})
	})

	describe('the bubble field laid out for its size', () => {
		const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'
		const BUBBLES = 'components/infrastructure/fan/web/global/artist-bubbles'
		const field = (n: number) =>
			Array.from({ length: n }, (_, i) => makeArtist(`a${i}`, `A${i}`))

		/** Lay the element out at `width` × `height` with Discovery's baseline. */
		function sizeTo(width: number, height: number): void {
			;(
				mockElement.getBoundingClientRect as ReturnType<typeof vi.fn>
			).mockReturnValue({ width, height, top: 0, left: 0 })
		}

		/** The physics bodies' artist ids, sorted. */
		const bodyIds = () =>
			((sut as any).physics.getBubbles() as { artist: Artist }[])
				.map((b) => b.artist.id)
				.sort()
		const ids = (artists: Artist[]) => artists.map((a) => a.id).sort()

		function measured(): { displayCount: number }[] {
			return dispatchedEvents
				.filter((e) => e.type === 'field-measured')
				.map((e) => e.detail)
		}

		beforeEach(() => {
			// jsdom computes no custom properties: Discovery's --orb-baseline.
			vi.spyOn(sut as any, 'readBaseline').mockReturnValue(16)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Initial bubble display with Discovery Orb"
		// @spec components/infrastructure/fan/web/route/discovery "Adding bubbles synchronizes pool and physics"
		it('shows the leading members up to the count, at the same bubble size', async () => {
			sizeTo(412, 578)
			sut.artists = field(50)
			await sut.attached()
			const reconcile = vi.spyOn((sut as any).physics, 'reconcile')

			sut.artistsChanged(field(50))

			const shown = reconcile.mock.calls[0][0] as {
				artist: Artist
				radius: number
			}[]
			expect(shown.map((p) => p.artist.id)).toEqual(field(30).map((a) => a.id))
			for (const { radius } of shown) {
				expect(radius).toBeGreaterThanOrEqual(30)
				expect(radius).toBeLessThanOrEqual(45)
			}
			expect(measured().at(-1)).toEqual({ displayCount: 30 })
			// The physics bodies are exactly the field's members shown.
			expect(bodyIds()).toEqual(ids(field(30)))
		})

		it(`@spec ${DISCOVERY} "Follows do not change the count"`, async () => {
			sizeTo(412, 578)
			sut.artists = field(50)
			await sut.attached()
			const reconcile = vi.spyOn((sut as any).physics, 'reconcile')
			const before = measured().length

			for (let i = 0; i < 5; i++) (sut as any).onAbsorbComplete(200)
			// A followed bubble leaves; the next member takes its place.
			sut.artistsChanged(field(50).slice(1))

			expect(measured()).toHaveLength(before)
			expect((sut as any).layout.displayCount).toBe(30)
			const shown = reconcile.mock.calls[0][0] as { artist: Artist }[]
			expect(shown).toHaveLength(30)
		})

		it(`@spec ${BUBBLES} "The floor stays where it is as the orb grows"`, async () => {
			sizeTo(412, 578)
			sut.artists = [makeArtist('rest', 'At Rest')]
			const init = vi.spyOn((sut as any).physics, 'init')
			await sut.attached()
			const floorY = (sut as any).layout.floorY
			expect(init).toHaveBeenCalledWith(412, 578, floorY)
			const [resting] = (sut as any).physics.getBubbles()
			const at = { ...resting.body.position }
			const Matter = (await import('matter-js')).default
			vi.mocked(Matter.Body.setPosition).mockClear()
			vi.mocked(Matter.Body.applyForce).mockClear()
			vi.mocked(Matter.Body.setVelocity).mockClear()

			// Five follows, and the frames that grow the orb from 0 to 5.
			// A frame steps the physics and the orb (the loop's drawing is left
			// out: jsdom has no canvas).
			for (let i = 0; i < 5; i++) (sut as any).onAbsorbComplete(200)
			for (let i = 0; i < 100; i++) {
				;(sut as any).physics.update(16)
				;(sut as any).orbRenderer.update(16)
			}

			// The orb reached its largest radius; the floor was never set again,
			// and nothing moved the bubble at rest.
			expect((sut as any).orbRenderer.orbRadius).toBeCloseTo(63.58, 1)
			expect(init).toHaveBeenCalledTimes(1)
			expect((sut as any).physics.floorY).toBe(floorY)
			expect(resting.body.position).toEqual(at)
			expect(Matter.Body.setPosition).not.toHaveBeenCalled()
			expect(Matter.Body.applyForce).not.toHaveBeenCalled()
			expect(Matter.Body.setVelocity).not.toHaveBeenCalled()
		})

		it(`@spec ${BUBBLES} "The floor moves with the field's size"`, async () => {
			let report: () => void = () => {}
			const Original = globalThis.ResizeObserver
			globalThis.ResizeObserver = class {
				constructor(callback: () => void) {
					report = callback
				}
				observe() {}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver
			try {
				sizeTo(412, 578)
				await sut.attached()
				const physics = (sut as any).physics
				const init = vi.spyOn(physics, 'init')
				const keepInside = vi.spyOn(physics, 'keepBubblesInside')

				// The field gets shorter (the page header appears).
				sizeTo(412, 450)
				report()
				await vi.advanceTimersByTimeAsync(200)

				const floorY = fieldLayout(412, 450, 16).floorY
				expect(init).toHaveBeenCalledWith(412, 450, floorY)
				expect(physics.floorY).toBe(floorY)
				// The bubbles below the new floor are moved back above it, once the
				// floor is set (bubble-physics.spec.ts, "sets the floor again for a
				// new field size, and moves bubbles below it back above").
				expect(keepInside).toHaveBeenCalled()
				expect(keepInside.mock.invocationCallOrder[0]).toBeGreaterThan(
					init.mock.invocationCallOrder[0],
				)
			} finally {
				globalThis.ResizeObserver = Original
			}
		})

		it(`@spec ${BUBBLES} "Orb radius increases on follow"`, async () => {
			sizeTo(412, 600)
			await sut.attached()
			const orb = (sut as any).orbRenderer
			const before = orb.orbRadius

			;(sut as any).onAbsorbComplete(200)
			// The stage formula: 24 px rising by 8.4 px per follow in a 600 px field.
			expect(orb.getStageParams().orbRadius).toBeCloseTo(32.4, 10)
			expect(orb.orbRadius).toBe(before)

			// It starts growing on the next frame…
			orb.update(16)
			expect(orb.orbRadius).toBeGreaterThan(before)
			expect(orb.orbRadius).toBeLessThan(32.4)

			// …and reaches the new radius within 200 ms of frames: still short of
			// it at 192 ms, there at 208 ms.
			for (let elapsed = 16; elapsed < 192; elapsed += 16) orb.update(16)
			expect(orb.orbRadius).toBeLessThan(32.4)
			orb.update(16)
			expect(orb.orbRadius).toBeCloseTo(32.4, 10)
		})

		it(`@spec ${DISCOVERY} "Resizing the field recomputes the count"`, async () => {
			let report: () => void = () => {}
			const Original = globalThis.ResizeObserver
			globalThis.ResizeObserver = class {
				constructor(callback: () => void) {
					report = callback
				}
				observe() {}
				unobserve() {}
				disconnect() {}
			} as unknown as typeof ResizeObserver
			try {
				sizeTo(412, 578)
				sut.artists = field(50)
				await sut.attached()
				const reconcile = vi.spyOn((sut as any).physics, 'reconcile')

				// The phone turns: the field is now far taller.
				sizeTo(412, 1011)
				report()
				await vi.advanceTimersByTimeAsync(200)

				expect(measured().at(-1)?.displayCount).toBe(50)
				const shown = reconcile.mock.calls.at(-1)?.[0] as unknown[]
				expect(shown).toHaveLength(50)
			} finally {
				globalThis.ResizeObserver = Original
			}
		})

		it(`@spec ${DISCOVERY} "Removing a bubble synchronizes pool and physics"`, async () => {
			sizeTo(412, 578)
			sut.artists = field(31)
			await sut.attached()
			const reconcile = vi.spyOn((sut as any).physics, 'reconcile')

			// a0 is followed and leaves the field: a30, waiting, enters.
			sut.artistsChanged(field(31).slice(1))

			const shown = reconcile.mock.calls[0][0] as { artist: Artist }[]
			expect(shown.map((p) => p.artist.id)).toEqual(
				field(31)
					.slice(1)
					.map((a) => a.id),
			)
			// Once a0's body has faded out, no orphan remains: the bodies are
			// exactly the members shown, a30 among them.
			;(sut as any).physics.update(1000)
			expect(bodyIds()).toEqual(ids(field(31).slice(1)))
		})

		it('moves the floor when the page’s bottom band appears or goes, at the same size', async () => {
			// A short field, where the swap tile's band lies above the floor the
			// orb alone would set.
			sizeTo(412, 420)
			let clearance = 0
			const readLength = (sut as any).readLength.bind(sut)
			vi.spyOn(sut as any, 'readLength').mockImplementation((property) =>
				property === '--bubble-floor-clearance'
					? clearance
					: readLength(property),
			)
			await sut.attached()
			const init = vi.spyOn((sut as any).physics, 'init')
			const before = (sut as any).physics.floorY
			expect(before).toBe(fieldLayout(412, 420, 16).floorY)

			// The swap tile appears (a guest signs in): 118 px kept clear.
			clearance = 118
			sut.floorBand = true
			;(sut as any).floorBandChanged()
			await vi.waitFor(() => expect(init).toHaveBeenCalled())

			const floorY = fieldLayout(412, 420, 16, 118).floorY
			expect(floorY).toBe(420 - 118)
			expect(floorY).toBeLessThan(before)
			expect(init).toHaveBeenLastCalledWith(412, 420, floorY)
			expect((sut as any).physics.floorY).toBe(floorY)
		})

		it(`@spec ${DISCOVERY} "Physics never silently drops a target member" (a reconcile)`, async () => {
			sizeTo(412, 578)
			await sut.attached()
			const warn = vi.spyOn((sut as any).logger, 'warn')
			vi.spyOn((sut as any).physics, 'reconcile').mockReturnValue(3)

			sut.artistsChanged(field(5))

			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('hard capacity ceiling'),
				{ dropped: 3 },
			)
		})

		it(`@spec ${DISCOVERY} "Physics never silently drops a target member" (a tap-origin spawn)`, async () => {
			sizeTo(412, 578)
			await sut.attached()
			const warn = vi.spyOn((sut as any).logger, 'warn')
			vi.spyOn((sut as any).physics, 'update').mockReturnValue(2)

			;(sut as any).loop(performance.now() + 16)

			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('hard capacity ceiling'),
				{ dropped: 2 },
			)
		})

		it(`@spec ${BUBBLES} "A grown orb passes behind the bubbles"`, async () => {
			sizeTo(412, 600)
			sut.artists = field(3)
			await sut.attached()
			const order: string[] = []
			const orb = (sut as any).orbRenderer
			for (const layer of [
				'renderGroundGlow',
				'renderLightRays',
				'render',
				'renderOrbitals',
				'renderShockwaves',
			]) {
				vi.spyOn(orb, layer).mockImplementation(() => order.push(layer))
			}
			vi.spyOn(sut as any, 'renderBubble').mockImplementation(() => {
				order.push('bubble')
				return 'body-and-name'
			})
			vi.spyOn((sut as any).absorptionAnimator, 'render').mockImplementation(
				() => order.push('absorption'),
			)
			vi.spyOn((sut as any).tapEffects, 'render').mockImplementation(() =>
				order.push('tap'),
			)

			;(sut as any).render()

			const at = (layer: string) => order.indexOf(layer)
			const firstBubble = at('bubble')
			expect(firstBubble).toBeGreaterThan(-1)
			// The orb, its orbitals and its light rays are behind every bubble...
			for (const layer of ['renderLightRays', 'render', 'renderOrbitals']) {
				expect(at(layer)).toBeLessThan(firstBubble)
			}
			// ...the burst, comet trail and absorption in front of them.
			const lastBubble = order.lastIndexOf('bubble')
			expect(at('tap')).toBeGreaterThan(lastBubble)
			expect(at('absorption')).toBeGreaterThan(lastBubble)
		})

		it(`@spec ${BUBBLES} "A grown orb passes behind the bubbles" (a tap on a bubble over the orb)`, async () => {
			sizeTo(412, 600)
			sut.artists = [makeArtist('over', 'Over The Orb')]
			await sut.attached()
			for (let i = 0; i < 5; i++) (sut as any).onAbsorbComplete(200)
			const orb = (sut as any).orbRenderer
			const [bubble] = (sut as any).physics.getBubbles()
			// The bubble rests where the grown orb is drawn behind it.
			bubble.body.position = { x: orb.orbX, y: orb.orbY }
			dispatchedEvents.length = 0

			;(sut as any).handleInteraction(orb.orbX, orb.orbY)

			const selected = dispatchedEvents.find(
				(e) => e.type === 'artist-selected',
			)
			expect(selected?.detail.artist.id).toBe('over')
		})
	})

	describe('the orb baseline the page sets', () => {
		function onElement(style: string): void {
			const el = document.createElement('div')
			el.setAttribute('style', style)
			document.body.append(el)
			;(sut as any).element = el
		}

		afterEach(() => {
			document.body.replaceChildren()
		})

		it('logs an error when the page sets no --orb-baseline, and still lays the field out at 0', () => {
			onElement('')
			const error = vi.spyOn((sut as any).logger, 'error')

			expect((sut as any).readBaseline()).toBe(0)
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining('--orb-baseline is not set'),
				{ baseline: 0 },
			)
		})

		it('reads the baseline the page sets, without an error', () => {
			onElement('--orb-baseline: 16px')
			const error = vi.spyOn((sut as any).logger, 'error')

			expect((sut as any).readBaseline()).toBe(16)
			expect(error).not.toHaveBeenCalled()
		})
	})

	describe('artistsChanged — reconcile placements', () => {
		it('forwards the bound placement hints to physics.reconcile', async () => {
			await sut.attached()
			const reconcileSpy = vi.spyOn((sut as any).physics, 'reconcile')

			const placements = new Map([['b', { x: 12, y: 34 }]])
			sut.placements = placements
			sut.artistsChanged([makeArtist('a', 'A'), makeArtist('b', 'B')])

			expect(reconcileSpy).toHaveBeenCalledWith(expect.any(Array), {
				placements,
				keepGhosts: false,
				entrance: true,
			})
		})

		it('reconciles the real members of a mixed field and keeps the ghosts', async () => {
			await sut.attached()
			const reconcileSpy = vi.spyOn((sut as any).physics, 'reconcile')
			const ghost = {
				id: '__ghost__1',
				name: '',
				mbid: '',
				isGhost: true as const,
			}

			sut.artistsChanged([makeArtist('a', 'A'), ghost])

			const [target, opts] = reconcileSpy.mock.calls[0] as [
				{ artist: { id: string } }[],
				{ keepGhosts: boolean },
			]
			expect(target.map((p) => p.artist.id)).toEqual(['a'])
			expect(opts.keepGhosts).toBe(true)
		})
	})

	describe('ghosts before the physics engine', () => {
		const ghosts = (n: number) =>
			Array.from({ length: n }, (_, i) => ({
				id: `__ghost__${i}`,
				name: '',
				mbid: '',
				isGhost: true as const,
			}))

		it('draws the cold visit ghosts and starts the frame loop before the engine loads', async () => {
			let loadEngine: () => void = () => {}
			vi.spyOn((sut as any).physics, 'init').mockReturnValue(
				new Promise<void>((r) => {
					loadEngine = r
				}),
			)
			let frame: FrameRequestCallback | undefined
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				frame = cb
				return 1
			})
			sut.artists = ghosts(5)

			const attaching = sut.attached()
			await Promise.resolve()
			await Promise.resolve()

			// The engine is still loading, yet a frame is scheduled and draws ghosts.
			expect(frame).toBeDefined()
			;(mockCtx.arc as ReturnType<typeof vi.fn>).mockClear()
			// The ghosts bleed in over about 1.7 s; once it is over they are all drawn.
			frame?.(performance.now() + 2000)
			expect(
				(mockCtx.arc as ReturnType<typeof vi.fn>).mock.calls.length,
			).toBeGreaterThanOrEqual(5)
			expect(
				dispatchedEvents.some(
					(e) => e.type === 'reveal-mark' && e.detail.mark === 'ghosts',
				),
			).toBe(true)

			loadEngine()
			await attaching
		})

		it('takes the ghosts off when the field is emptied before the engine is up', async () => {
			let engineUp: () => void = () => {}
			vi.spyOn((sut as any).physics, 'init').mockReturnValue(
				new Promise<void>((r) => {
					engineUp = r
				}),
			)
			vi.spyOn((sut as any).physics, 'addBubbles').mockImplementation(() => {})
			const reconcile = vi
				.spyOn((sut as any).physics, 'reconcile')
				.mockReturnValue(0)
			sut.artists = ghosts(3)

			const attached = sut.attached()
			await vi.waitFor(() => expect((sut as any).placeholders).toHaveLength(3))
			// The load failed: no artist is coming into these ghosts.
			sut.artists = []
			engineUp()
			await attached

			expect(reconcile).toHaveBeenCalledWith([])
		})

		it('hands the placeholders to the engine where they are drawn, then reveals real artists into them', async () => {
			let loadEngine: () => void = () => {}
			const physics = (sut as any).physics
			const init = physics.init.bind(physics)
			vi.spyOn(physics, 'init').mockImplementation(
				(w: number, h: number) =>
					new Promise<void>((r) => {
						loadEngine = () => void init(w, h).then(r)
					}),
			)
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			const addBubbles = vi.spyOn(physics, 'addBubbles')
			const reconcile = vi.spyOn(physics, 'reconcile')
			sut.artists = ghosts(3)

			const attaching = sut.attached()
			await Promise.resolve()
			await Promise.resolve()
			const drawn = (sut as any).placeholders.map(
				(b: { body: { position: { x: number; y: number } } }) =>
					b.body.position,
			)
			// Real artists arrive while the engine is still loading.
			sut.artists = [makeArtist('a1', 'One'), ...ghosts(3).slice(1)]
			sut.artistsChanged(sut.artists)
			expect(reconcile).not.toHaveBeenCalled()

			loadEngine()
			await attaching

			const seeded = addBubbles.mock.calls[0][0] as {
				position: { x: number; y: number }
			}[]
			expect(seeded.map((p) => p.position)).toEqual(drawn)
			expect(reconcile).toHaveBeenCalledOnce()
			expect(
				(reconcile.mock.calls[0][0] as { artist: { id: string } }[]).map(
					(p) => p.artist.id,
				),
			).toEqual(['a1'])
		})
	})

	describe('device pixel ratio', () => {
		it('renders at most at 2x on a 3x screen', async () => {
			vi.stubGlobal('devicePixelRatio', 3)
			try {
				await sut.attached()
				expect(mockCanvas.width).toBe(800)
				expect(mockCanvas.height).toBe(1200)
				expect(mockCtx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
			} finally {
				vi.unstubAllGlobals()
				sut.detaching()
			}
		})
	})

	describe('bubble sprites', () => {
		function bubble(
			name: string,
			opts: { scale?: number; opacity?: number; ghost?: boolean } = {},
		) {
			return {
				body: { position: { x: 120, y: 80 } },
				artist: opts.ghost
					? {
							id: `__ghost__${name}`,
							name: '',
							mbid: '',
							isGhost: true as const,
						}
					: makeArtist(name, name),
				radius: 40,
				scale: opts.scale ?? 1,
				opacity: opts.opacity ?? 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}
		}

		function drawn() {
			const calls = (fn: unknown) =>
				(fn as ReturnType<typeof vi.fn>).mock.calls.length
			return {
				images: calls(mockCtx.drawImage),
				texts: calls(mockCtx.fillText),
			}
		}

		/** Draw the frames from now on as long after the sprites arrived. */
		function afterTheFade(): void {
			;(sut as any).lastTime = performance.now() + 1000
		}

		it('draws a full-size body directly until its sprite arrives, and the name only from its sprite', () => {
			const worker = installSprites(sut)
			;(sut as any).ctx = mockCtx

			expect((sut as any).renderBubble(bubble('Ado'), false)).toBe('body')
			expect(mockCtx.arc).toHaveBeenCalled()
			expect(drawn()).toEqual({ images: 0, texts: 0 })

			;(sut as any).sprites.flush()
			worker.answerAll()
			afterTheFade()
			expect((sut as any).renderBubble(bubble('Ado'), false)).toBe(
				'body-and-name',
			)

			// Body and label sprites, centered on the bubble.
			expect(mockCtx.drawImage).toHaveBeenCalledTimes(2)
			expect(mockCtx.drawImage).toHaveBeenLastCalledWith(
				expect.anything(),
				80,
				40,
				80,
				80,
			)
			expect(mockCtx.fillText).not.toHaveBeenCalled()
		})

		it('draws nothing for a bubble popping from a tap until its sprites arrive, and asks for them', () => {
			const worker = installSprites(sut)
			;(sut as any).ctx = mockCtx

			expect(
				(sut as any).renderBubble(bubble('Ado', { scale: 0.5 }), false),
			).toBe('nothing')
			expect(mockCtx.arc).not.toHaveBeenCalled()
			expect(mockCtx.fillText).not.toHaveBeenCalled()

			;(sut as any).sprites.flush()
			expect(worker.posted.flat().map((r) => r.kind)).toEqual(['body', 'label'])
			worker.answerAll()
			afterTheFade()
			expect(
				(sut as any).renderBubble(bubble('Ado', { scale: 0.5 }), false),
			).toBe('body-and-name')
			// Pasted at half size.
			expect(mockCtx.drawImage).toHaveBeenLastCalledWith(
				expect.anything(),
				100,
				60,
				40,
				40,
			)
		})

		it('draws a ghost from its sprite once painted, and directly before', () => {
			const worker = installSprites(sut)
			;(sut as any).ctx = mockCtx

			expect(
				(sut as any).renderBubble(bubble('g', { ghost: true }), false),
			).toBe('body')
			expect(mockCtx.arc).toHaveBeenCalled()
			;(sut as any).sprites.flush()
			worker.answerAll()
			;(sut as any).renderBubble(bubble('g', { ghost: true }), false)
			expect(mockCtx.drawImage).toHaveBeenCalledOnce()
		})

		it('asks for the sprites of every bubble on the field and queued to enter it when the field changes', async () => {
			const worker = installSprites(sut)
			await sut.attached()
			vi.spyOn((sut as any).physics, 'pendingSpawnParams').mockReturnValue([
				{ artist: makeArtist('q1', 'Queued'), radius: 33 },
			])

			sut.artistsChanged([makeArtist('a1', 'One'), makeArtist('a2', 'Two')])

			const labels = worker.posted
				.flat()
				.filter((r) => r.kind === 'label')
				.map((r) => r.name)
			expect(labels).toEqual(expect.arrayContaining(['One', 'Two', 'Queued']))
		})

		it('starts the worker on attach and terminates it, releasing the sprites, on detach', async () => {
			const worker = installSprites(sut)
			await sut.attached()
			expect((sut as any).sprites.offMainThread).toBe(true)
			sut.artistsChanged([makeArtist('a1', 'One')])
			const [first] = worker.answerAll()

			sut.detaching()

			expect(worker.terminate).toHaveBeenCalledOnce()
			expect(first.close).toHaveBeenCalledOnce()
		})

		it('lets the absorbing bubble paste its name sprite, scaled, and draws no name before it has one', () => {
			const worker = installSprites(sut)
			;(sut as any).ctx = mockCtx
			const drawLabel = (sut as any).absorptionAnimator.drawLabel

			drawLabel('Ado', 10, 20, 40, 0.5)
			expect(drawn()).toEqual({ images: 0, texts: 0 })

			;(sut as any).sprites.flush()
			worker.answerAll()
			drawLabel('Ado', 10, 20, 40, 0.5)

			expect(mockCtx.drawImage).toHaveBeenLastCalledWith(
				expect.anything(),
				-10,
				0,
				40,
				40,
			)
		})
	})

	describe('cold-load reveal with sprites', () => {
		function revealed(name: string) {
			return {
				body: { position: { x: 120, y: 80 } },
				artist: makeArtist(name, name),
				radius: 40,
				scale: 1,
				opacity: 0.9,
				isSpawning: true,
				spawnProgress: 0.8,
				revealInPlace: true,
				isFadingOut: false,
				fadeOutProgress: 0,
			}
		}

		function prepareFrame(bubbles: unknown[]) {
			;(sut as any).ctx = mockCtx
			;(sut as any).sizeCanvas()
			;(sut as any).placeholders = bubbles
		}

		const marks = () =>
			dispatchedEvents
				.filter((e) => e.type === 'reveal-mark')
				.map((e) => e.detail.mark)

		/**
		 * Answer the worker's requests as painted at `time`; returns the bitmaps
		 * of the names among them.
		 */
		function answerNames(worker: FakeSpriteWorker, time: number): unknown[] {
			vi.spyOn(performance, 'now').mockReturnValue(time)
			const requests = worker.posted.flat().slice(worker.answered)
			const bitmaps = worker.answerAll()
			return bitmaps.filter((_, i) => requests[i].kind === 'label')
		}

		/** Draw the frame at `time`; returns the alpha each of `names` was pasted at. */
		function frameAt(time: number, names: unknown[] = []): number[] {
			const alphas: number[] = []
			mockCtx.drawImage = vi.fn((image: unknown) => {
				if (names.includes(image)) alphas.push(mockCtx.globalAlpha)
			}) as unknown as CanvasRenderingContext2D['drawImage']
			;(sut as any).lastTime = time
			;(sut as any).render()
			return alphas
		}

		// The name's share of a bubble at opacity 0.9, above the threshold of 0.55.
		const AT_OPACITY = (0.9 - 0.55) / 0.45

		// @spec components/infrastructure/fan/web/route/discovery "Name preparation has not finished"
		it('draws the body without the name until the name is prepared, then fades it in', () => {
			const worker = installSprites(sut)
			prepareFrame([revealed('Ado')])

			frameAt(1000)

			expect(marks()).toEqual(['ghosts'])
			expect(mockCtx.fillText).not.toHaveBeenCalled()
			expect(mockCtx.measureText).not.toHaveBeenCalled()

			const names = answerNames(worker, 1010)
			// Half of the 150 ms fade, not the full strength the bubble's opacity allows.
			expect(frameAt(1085, names)).toEqual([0.5])
			expect(marks()).toEqual(['ghosts', 'first-name', 'all-names'])
			expect(frameAt(1160, names)).toEqual([AT_OPACITY])
			expect(mockCtx.fillText).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Normal frame rate"
		// @spec components/infrastructure/fan/web/route/discovery "Slow frames"
		it('shows a prepared name at once, as strong as its bubble allows', () => {
			const worker = installSprites(sut)
			;(sut as any).sprites.label('Ado', 40)
			;(sut as any).sprites.flush()
			const names = answerNames(worker, 100)
			prepareFrame([revealed('Ado')])

			expect(frameAt(1000, names)).toEqual([AT_OPACITY])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
		it('shows a late name without a fade under reduced motion', () => {
			;(sut as any).animation.reducedMotion = true
			const worker = installSprites(sut)
			prepareFrame([revealed('Ado')])
			frameAt(1000)

			const names = answerNames(worker, 1010)

			expect(frameAt(1016, names)).toEqual([AT_OPACITY])
		})

		// @spec components/infrastructure/fan/web/route/discovery "A name appears after its bubble"
		it('marks the names in the frames that put them on screen', () => {
			const worker = installSprites(sut)
			// A bubble popping in is not full size: it waits for its sprites.
			prepareFrame([{ ...revealed('Ado'), scale: 0.9, revealInPlace: false }])

			frameAt(1000)
			expect(marks()).toEqual([])

			answerNames(worker, 1010)
			frameAt(1016)
			expect(marks()).toEqual(['ghosts', 'first-name', 'all-names'])
		})
	})

	describe('canvas size', () => {
		it('reads the element size once while attaching, so it forces at most one layout', async () => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			const rect = mockElement.getBoundingClientRect as ReturnType<typeof vi.fn>
			rect.mockClear()

			await sut.attached()

			expect(rect).toHaveBeenCalledTimes(1)
			expect(mockCanvas.style.width).toBe('400px')
			expect(mockCanvas.style.height).toBe('600px')
		})

		it('reads the element size on layout, never in a frame', async () => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			await sut.attached()
			const rect = mockElement.getBoundingClientRect as ReturnType<typeof vi.fn>
			rect.mockClear()

			;(sut as any).loop(performance.now() + 16)
			;(sut as any).loop(performance.now() + 32)

			expect(rect).not.toHaveBeenCalled()
			expect(mockCtx.clearRect).toHaveBeenCalledWith(0, 0, 400, 600)
		})
	})

	// Building the audio graph waits for the audio device: about 0.2 s without a
	// frame in a browser that has played no sound yet.
	describe('audio graph', () => {
		let prepare: ReturnType<typeof vi.spyOn>
		let now: number
		const ghost = (id: string): Artist => ({
			id,
			name: '',
			mbid: '',
			isGhost: true as const,
		})

		beforeEach(() => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			installSprites(sut)
			prepare = vi.spyOn((sut as any).audio, 'prepare')
		})

		/** Run the loop and the clock for `ms`, one frame every 16 ms. */
		async function run(ms: number) {
			for (let t = 0; t < ms; t += 16) {
				now += 16
				;(sut as any).loop(now)
				await vi.advanceTimersByTimeAsync(16)
			}
		}

		it('is not built while the first field bleeds in, but within 1.1 s after', async () => {
			sut.artists = [ghost('g1'), ghost('g2')]
			await sut.attached()
			now = performance.now()
			const entering = () =>
				(sut as any).shownBubbles().some((b: any) => b.entrance !== undefined)

			await run(160)
			expect(entering()).toBe(true)
			while (entering()) await run(16)
			expect(prepare).not.toHaveBeenCalled()

			await run(1100)

			expect(prepare).toHaveBeenCalledOnce()
		})

		it('waits for the first bubble when the field is still empty', async () => {
			sut.artists = []
			await sut.attached()
			now = performance.now()

			await run(1500)

			expect(prepare).not.toHaveBeenCalled()
		})

		it('is built within 1.1 s for a cached field, which does not bleed in', async () => {
			sut.artists = [makeArtist('a', 'A'), makeArtist('b', 'B')]
			await sut.attached()
			now = performance.now()

			await run(1100)

			expect(prepare).toHaveBeenCalledOnce()
		})

		it('is not built after the canvas is detached', async () => {
			sut.artists = [makeArtist('a', 'A')]
			await sut.attached()
			now = performance.now()
			await run(160)

			sut.detaching()
			await vi.advanceTimersByTimeAsync(2000)

			expect(prepare).not.toHaveBeenCalled()
		})
	})

	describe('sound during the first entrance', () => {
		const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'
		let now: number
		// The engine of the field: the real one, over a stand-in Web Audio.
		let audio: any

		beforeEach(() => {
			FakeAudioContext.created = []
			vi.stubGlobal('AudioContext', FakeAudioContext)
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			installSprites(sut)
			audio = (sut as any).audio
		})

		afterEach(() => {
			vi.unstubAllGlobals()
			localStorage.clear()
		})

		const entering = () =>
			(sut as any).shownBubbles().some((b: any) => b.entrance !== undefined)

		/** Run the loop and the clock for `ms`, one frame every 16 ms. */
		async function run(ms: number) {
			for (let t = 0; t < ms; t += 16) {
				now += 16
				;(sut as any).loop(now)
				await vi.advanceTimersByTimeAsync(16)
			}
		}

		async function bleedIn(artists: Artist[]) {
			sut.firstDisplay = true
			sut.artists = artists
			await sut.attached()
			now = performance.now()
			// Far enough in that a bubble can be seen and tapped.
			await run(800)
			expect(entering()).toBe(true)
		}

		async function toTheEnd() {
			while (entering()) await run(16)
		}

		/** A press on the middle of the field's first bubble. */
		function tapBubble() {
			const bubble = (sut as any).physics.getBubbles()[0]
			const at = (sut as any).shownAt(bubble)
			;(sut as any).onPointerDown({ clientX: at.x, clientY: at.y })
		}

		const ghost = {
			id: '__ghost__0',
			name: '',
			mbid: '',
			isGhost: true as const,
		}

		it(`@spec ${DISCOVERY} "A fan who only watches"`, async () => {
			await bleedIn([ghost])
			// The Discovery timer, or any caller, while the field bleeds in.
			audio.prepare()
			expect(FakeAudioContext.created).toHaveLength(0)

			await toTheEnd()

			expect(FakeAudioContext.created).toHaveLength(1)
		})

		it(`@spec ${DISCOVERY} "A fan who comes from Welcome"`, async () => {
			// The tap on Welcome, a button that plays no sound.
			const welcome = document.createElement('button')
			audio.listenForFirstTap(welcome)
			welcome.click()

			await bleedIn([ghost])
			audio.playTutorialNote(0)

			expect(FakeAudioContext.created).toHaveLength(1)
			expect(FakeAudioContext.created[0].createOscillator).toHaveBeenCalled()
		})

		it(`@spec ${DISCOVERY} "A tap during the entrance"`, async () => {
			await bleedIn([makeArtist('a', 'A'), makeArtist('b', 'B')])

			tapBubble()

			expect(dispatchedEvents.map((e) => e.type)).toContain('artist-selected')
			expect(FakeAudioContext.created).toHaveLength(0)

			await toTheEnd()
			expect(FakeAudioContext.created).toHaveLength(1)
			tapBubble()
			expect(FakeAudioContext.created[0].createOscillator).toHaveBeenCalled()
		})

		it(`@spec ${DISCOVERY} "Sound Effects off"`, async () => {
			audio.setMuted(true)
			await bleedIn([makeArtist('a', 'A'), makeArtist('b', 'B')])

			tapBubble()
			await toTheEnd()
			await run(1100)

			expect(FakeAudioContext.created).toHaveLength(0)
		})

		it('lets go of sound when the field is paused or detached', async () => {
			await bleedIn([ghost])
			audio.prepare()

			sut.pause()
			expect(FakeAudioContext.created).toHaveLength(1)

			sut.resume()
			await run(16)
			expect((sut as any).releaseAudioHold).not.toBeNull()
			sut.detaching()
			expect((sut as any).releaseAudioHold).toBeNull()
		})
	})

	describe('frame timings', () => {
		let analytics: { capture: ReturnType<typeof vi.fn> }
		let now: number

		beforeEach(async () => {
			analytics = (sut as any).analytics
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			installSprites(sut)
			await sut.attached()
			now = performance.now()
		})

		/** Run `n` frames of the loop, `ms` apart. */
		function frames(n: number, ms: number) {
			for (let i = 0; i < n; i++) {
				now += ms
				;(sut as any).loop(now)
			}
		}

		const frameEvents = () =>
			analytics.capture.mock.calls.filter(
				(c) => c[0] === 'perf.discovery_frames',
			)

		// @spec components/infrastructure/fan/web/route/discovery "Fan leaves Discovery after browsing bubbles"
		it('sends one event with the frame figures when the fan leaves Discovery', () => {
			frames(1, 16)
			frames(597, 16)
			frames(2, 120)

			sut.detaching()

			expect(frameEvents()).toEqual([
				[
					'perf.discovery_frames',
					{
						frames: 599,
						interval_p50_ms: 16,
						interval_p95_ms: 16,
						longest_ms: 120,
						over_50ms: 2,
						bubbles: expect.any(Number),
						names_off_main_thread: true,
					},
				],
			])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Paused time is left out"
		it('leaves out the time the field is paused', () => {
			frames(100, 16)
			sut.pause()
			now += 20_000
			sut.resume()
			frames(100, 16)

			sut.detaching()

			const [[, props]] = frameEvents()
			// The first frame after each (re)start is not an interval.
			expect(props.frames).toBe(198)
			expect(props.longest_ms).toBe(16)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Visit too short to measure"
		it('sends nothing for a visit shorter than 30 frames', () => {
			frames(20, 16)

			sut.detaching()

			expect(frameEvents()).toEqual([])
		})

		// @spec components/infrastructure/fan/web/route/discovery "One event per visit"
		it('sends once, when the page is hidden, even if the fan comes back and leaves later', () => {
			frames(100, 16)
			setVisibility('hidden')
			document.dispatchEvent(new Event('visibilitychange'))
			expect(frameEvents()).toHaveLength(1)

			setVisibility('visible')
			document.dispatchEvent(new Event('visibilitychange'))
			frames(100, 16)
			sut.detaching()

			expect(frameEvents()).toHaveLength(1)
			expect(frameEvents()[0][1].frames).toBe(99)
		})

		it('ends the measurement when the route switches to the Concerts view', () => {
			frames(100, 16)

			sut.endFrameMeasurement()
			sut.pause()
			sut.resume()
			frames(100, 16)
			sut.detaching()

			expect(frameEvents()).toHaveLength(1)
		})

		it('removes its page-visibility listener on detach', () => {
			frames(100, 16)
			sut.detaching()
			analytics.capture.mockClear()

			setVisibility('hidden')
			document.dispatchEvent(new Event('visibilitychange'))

			expect(frameEvents()).toEqual([])
		})
	})

	describe('the entrance in the frame timings', () => {
		let analytics: { capture: ReturnType<typeof vi.fn> }
		let now: number

		beforeEach(() => {
			analytics = (sut as any).analytics
			vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(1)
			installSprites(sut)
		})

		/** Run `n` frames of the loop, `ms` apart. */
		function frames(n: number, ms: number) {
			for (let i = 0; i < n; i++) {
				now += ms
				;(sut as any).loop(now)
			}
		}

		/** Attach Discovery's canvas on a cold visit, or on one with a cached field. */
		async function open(cached: Artist[] = []) {
			sut.artists = cached
			sut.firstDisplay = cached.length === 0
			await sut.attached()
			now = performance.now()
			if (cached.length === 0) sut.artistsChanged([makeArtist('a1', 'One')])
		}

		const sent = () =>
			analytics.capture.mock.calls.find(
				(c) => c[0] === 'perf.discovery_frames',
			)?.[1]

		const ENTRANCE_KEYS = [
			'entrance_frames',
			'entrance_p95_ms',
			'entrance_longest_ms',
		]
		const entranceKeys = () =>
			Object.keys(sent()).filter((k) => ENTRANCE_KEYS.includes(k))

		// @spec components/infrastructure/fan/web/route/discovery "Cold visit is reported with its entrance"
		it('reports the figures of the first 2.2 s after the first bubble is drawn', async () => {
			await open()
			// The first bubble shows in the second frame of 100 ms.
			frames(2, 100)
			frames(1, 300)
			frames(19, 100)
			// Past the window: these count for the visit only.
			frames(40, 16)
			frames(1, 500)

			sut.detaching()

			expect(sent()).toMatchObject({
				frames: 62,
				longest_ms: 500,
				entrance_frames: 20,
				entrance_p95_ms: 300,
				entrance_longest_ms: 300,
			})
		})

		// @spec components/infrastructure/fan/web/route/discovery "Re-entry has no entrance to report"
		it('reports no entrance for a cached field painted again', async () => {
			await open([makeArtist('a1', 'One')])
			frames(200, 16)

			sut.detaching()

			expect(sent()).toMatchObject({ frames: 199 })
			expect(entranceKeys()).toEqual([])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Entrance cut short"
		it('reports no entrance when the field is paused within it', async () => {
			await open()
			// About 1 s of the entrance, then search mode.
			frames(12, 100)
			sut.pause()
			sut.resume()
			frames(100, 16)

			sut.detaching()

			expect(sent()).toBeDefined()
			expect(entranceKeys()).toEqual([])
		})

		// Under reduced motion the whole entrance is 100 ms, so one long frame
		// ends it before anything is drawn.
		it('reports the entrance that ends within one frame', async () => {
			;(sut as any).animation.reducedMotion = true
			await open()
			frames(1, 200)
			frames(30, 100)

			sut.detaching()

			expect(sent()).toMatchObject({ entrance_frames: 22 })
		})

		it('reports no entrance when the visit ends within it', async () => {
			await open()
			frames(2, 100)
			frames(60, 16)

			sut.detaching()

			expect(sent()).toBeDefined()
			expect(entranceKeys()).toEqual([])
		})
	})

	describe('bubbleCount', () => {
		it('should delegate to physics.bubbleCount', () => {
			vi.spyOn((sut as any).physics, 'bubbleCount', 'get').mockReturnValue(42)
			expect(sut.bubbleCount).toBe(42)
		})
	})

	describe('the drift at rest', () => {
		const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'
		const RADIUS = 40
		// The sides of the sprites the worker double paints for this radius.
		const BODY = RADIUS * 1.6 * 2
		const LABEL = RADIUS * 2

		const resting = (id: string, x: number, y: number, ghost = false) => ({
			body: { position: { x, y } },
			artist: ghost
				? { id, name: '', mbid: '', isGhost: true as const }
				: makeArtist(id, id),
			radius: RADIUS,
			scale: 1,
			opacity: 1,
			isSpawning: false,
			spawnProgress: 1,
			isFadingOut: false,
			fadeOutProgress: 0,
		})

		/** Put `bubbles` on an attached field, their sprites painted. */
		async function field(...bubbles: ReturnType<typeof resting>[]) {
			const worker = installSprites(sut)
			await sut.attached()
			for (const b of bubbles) {
				;(sut as any).physics.bubbleMap.set(b.artist.id, b)
			}
			;(sut as any).render()
			worker.answerAll()
			dispatchedEvents.length = 0
		}

		/**
		 * Run 60 s of frames; every paste of a sprite as its centre and its sides,
		 * frame by frame.
		 */
		function watch() {
			const paste = mockCtx.drawImage as ReturnType<typeof vi.fn>
			;(sut as any).lastTime = 0
			return Array.from({ length: 60 * 60 }, (_, i) => {
				paste.mockClear()
				;(sut as any).loop(((i + 1) * 1000) / 60)
				return paste.mock.calls.map(([, x, y, w, h]) => ({
					x: x + w / 2,
					y: y + h / 2,
					w: w as number,
					h: h as number,
				}))
			})
		}

		const range = (values: number[]) =>
			Math.max(...values) - Math.min(...values)

		it(`@spec ${DISCOVERY} "The fan only watches"`, async () => {
			;(sut as any).animation.enabled = true
			await field(resting('Ado', 120, 80), resting('g', 260, 300, true))

			const frames = watch()

			// The ghost's body, then the artist's body and name, in field order.
			for (const [index, rest] of [
				[0, { x: 120, y: 80 }],
				[2, { x: 260, y: 300 }],
			] as const) {
				const seen = frames.map((frame) => frame[index])
				for (const p of seen) {
					expect(Math.abs(p.x - rest.x)).toBeLessThanOrEqual(6)
					expect(Math.abs(p.y - rest.y)).toBeLessThanOrEqual(6)
					expect(Math.abs(p.w / BODY - 1)).toBeLessThanOrEqual(0.02)
					expect(Math.abs(p.h / BODY - 1)).toBeLessThanOrEqual(0.02)
				}
				expect(range(seen.map((p) => p.x))).toBeGreaterThan(4)
				expect(range(seen.map((p) => p.y))).toBeGreaterThan(4)
				expect(range(seen.map((p) => p.w))).toBeGreaterThan(1)
			}
			// The name drifts with its body and is not stretched.
			for (const frame of frames) {
				const [body, name] = frame
				expect([name.w, name.h]).toEqual([LABEL, LABEL])
				expect(name.x).toBeCloseTo(body.x, 6)
				expect(name.y).toBeCloseTo(body.y, 6)
			}
		})

		it(`@spec ${DISCOVERY} "Animation off"`, async () => {
			await field(resting('Ado', 120, 80), resting('g', 260, 300, true))

			const frames = watch()

			expect(frames[0]).toEqual([
				{ x: 120, y: 80, w: BODY, h: BODY },
				{ x: 120, y: 80, w: LABEL, h: LABEL },
				{ x: 260, y: 300, w: BODY, h: BODY },
			])
			for (const frame of frames) expect(frame).toEqual(frames[0])
		})

		it('drifts a bubble resting against an edge away from it only', async () => {
			;(sut as any).animation.enabled = true
			// Against the left and top edges, and against the right edge of the
			// 400 px wide field.
			await field(
				resting('g', RADIUS, RADIUS, true),
				resting('h', 400 - RADIUS, 300, true),
			)

			const frames = watch()

			const corner = frames.map((frame) => frame[0])
			const right = frames.map((frame) => frame[1])
			expect(Math.min(...corner.map((p) => p.x))).toBeCloseTo(RADIUS, 6)
			expect(Math.min(...corner.map((p) => p.y))).toBeCloseTo(RADIUS, 6)
			expect(Math.max(...right.map((p) => p.x))).toBeCloseTo(400 - RADIUS, 6)
			// Away from the edge it still drifts.
			expect(range(corner.map((p) => p.x))).toBeGreaterThan(2)
			expect(range(right.map((p) => p.x))).toBeGreaterThan(2)
		})

		/** Turn the drift to a moment that shows a bubble at (`x`, `y`) far right. */
		function driftRight(x: number, y: number) {
			let t = 0
			while (driftOffset(x, y, t).dx < 5.5) t += 0.01
			;(sut as any).driftClock = t
			const { dx, dy } = driftOffset(x, y, t)
			return { x: x + dx, y: y + dy }
		}

		it(`@spec ${DISCOVERY} "Tap on a drifting bubble"`, async () => {
			;(sut as any).animation.enabled = true
			await field(resting('Ado', 120, 200))
			const shown = driftRight(120, 200)
			const press = vi.spyOn((sut as any).tapEffects, 'addPress')
			const rupture = vi.spyOn((sut as any).tapEffects, 'addRupture')
			const burst = vi.spyOn((sut as any).absorptionAnimator, 'spawnBurst')
			const absorb = vi.spyOn(
				(sut as any).absorptionAnimator,
				'startAbsorption',
			)

			// Just inside the right edge of the bubble as shown: outside the
			// circle of its body.
			;(sut as any).onPointerDown({
				clientX: shown.x + RADIUS - 0.5,
				clientY: shown.y,
			})
			;(sut as any).tapEffects.update(1000)

			expect(dispatchedEvents.map((e) => e.type)).toEqual([
				'artist-selected',
				'need-more-bubbles',
			])
			for (const event of dispatchedEvents) {
				expect(event.detail.position).toEqual(shown)
			}
			expect(press.mock.calls[0].slice(0, 2)).toEqual([shown.x, shown.y])
			expect(rupture.mock.calls[0].slice(0, 2)).toEqual([shown.x, shown.y])
			expect(burst.mock.calls[0].slice(0, 2)).toEqual([shown.x, shown.y])
			expect(absorb.mock.calls[0].slice(2, 4)).toEqual([shown.x, shown.y])
		})

		it('selects a drifting bubble from its button where it is shown', async () => {
			;(sut as any).animation.enabled = true
			await field(resting('Ado', 120, 200))
			const shown = driftRight(120, 200)

			sut.pressButton('Ado')

			expect(dispatchedEvents[0].type).toBe('artist-selected')
			expect(dispatchedEvents[0].detail.position).toEqual(shown)
		})
	})

	describe('handleInteraction (DOM event dispatch)', () => {
		it('should dispatch artist-selected and need-more-bubbles events on bubble tap', async () => {
			await sut.attached()
			// Leave out the layout report sent while attaching.
			dispatchedEvents.length = 0

			const artist = makeArtist('a1', 'Tapped Artist')
			const mockPhysicsBubble = {
				body: { position: { x: 150, y: 250 } },
				artist,
				radius: 30,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}

			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(
				mockPhysicsBubble,
			)
			vi.spyOn((sut as any).physics, 'removeBubble').mockReturnValue(
				mockPhysicsBubble,
			)
			vi.spyOn((sut as any).absorptionAnimator, 'startAbsorption')

			// Call handleInteraction directly
			;(sut as any).handleInteraction(150, 250)

			expect(dispatchedEvents).toHaveLength(2)

			// First event: artist-selected
			expect(dispatchedEvents[0].type).toBe('artist-selected')
			expect(dispatchedEvents[0].detail.artist).toBe(artist)
			expect(dispatchedEvents[0].detail.position).toEqual({ x: 150, y: 250 })

			// Second event: need-more-bubbles
			expect(dispatchedEvents[1].type).toBe('need-more-bubbles')
			expect(dispatchedEvents[1].detail.artistId).toBe('a1')
			expect(dispatchedEvents[1].detail.artistName).toBe('Tapped Artist')
			expect(dispatchedEvents[1].detail.position).toEqual({ x: 150, y: 250 })
		})

		it('should not dispatch events when no bubble at tap position', async () => {
			await sut.attached()
			dispatchedEvents.length = 0

			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(undefined)

			;(sut as any).handleInteraction(999, 999)

			expect(dispatchedEvents).toHaveLength(0)
		})

		it('should remove tapped bubble from physics and start absorption', async () => {
			await sut.attached()

			const artist = makeArtist('a1', 'Absorbed')
			const mockBubble = {
				body: { position: { x: 100, y: 200 } },
				artist,
				radius: 30,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}

			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(mockBubble)
			const removeSpy = vi
				.spyOn((sut as any).physics, 'removeBubble')
				.mockReturnValue(mockBubble)
			const absorptionSpy = vi.spyOn(
				(sut as any).absorptionAnimator,
				'startAbsorption',
			)

			;(sut as any).handleInteraction(100, 200)

			// The bubble is removed immediately; absorption begins after the brief
			// squash-and-stretch press pre-roll, flushed here by advancing the
			// tap-effects clock past its lifetime.
			expect(removeSpy).toHaveBeenCalledWith('a1')
			;(sut as any).tapEffects.update(100)
			expect(absorptionSpy).toHaveBeenCalledWith(
				'a1',
				'Absorbed',
				100,
				200,
				expect.any(Number), // orbX
				expect.any(Number), // orbY
				30, // radius
				expect.any(Number), // hue
				expect.any(Function), // onComplete
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Signed-in fan at the limit taps a bubble"
		it('keeps the bubble in the field when the parent cancels the tap', async () => {
			await sut.attached()
			const artist = makeArtist('a1', 'At The Limit')
			const mockBubble = {
				body: { position: { x: 100, y: 200 } },
				artist,
				radius: 30,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}
			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(mockBubble)
			const removeSpy = vi.spyOn((sut as any).physics, 'removeBubble')
			const absorptionSpy = vi.spyOn(
				(sut as any).absorptionAnimator,
				'startAbsorption',
			)
			vi.mocked(mockElement.dispatchEvent).mockImplementation((event) => {
				dispatchedEvents.push(event as CustomEvent)
				event.preventDefault()
				return !event.defaultPrevented
			})
			dispatchedEvents.length = 0

			;(sut as any).handleInteraction(100, 200)
			;(sut as any).tapEffects.update(100)

			expect(removeSpy).not.toHaveBeenCalled()
			expect(absorptionSpy).not.toHaveBeenCalled()
			expect(dispatchedEvents.map((e) => e.type)).toEqual(['artist-selected'])
		})

		it('should prevent concurrent interactions (isProcessing guard)', async () => {
			await sut.attached()

			const artist = makeArtist('a1', 'Guard')
			const mockBubble = {
				body: { position: { x: 100, y: 200 } },
				artist,
				radius: 30,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}

			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(mockBubble)
			const remove = vi
				.spyOn((sut as any).physics, 'removeBubble')
				.mockReturnValue(mockBubble)
			let selections = 0
			mockElement.dispatchEvent = vi.fn((event: Event) => {
				if (event.type === 'artist-selected' && ++selections === 1) {
					// A listener presses again while the first press is handled.
					;(sut as any).handleInteraction(100, 200)
				}
				return true
			})

			;(sut as any).handleInteraction(100, 200)

			expect(selections).toBe(1)
			expect(remove).toHaveBeenCalledTimes(1)
		})
	})

	describe('onAbsorbComplete (gesture-driven activation)', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Follow an artist during onboarding"
		it('advances the orb one stage, celebrates, and plays the tone on each follow', async () => {
			await sut.attached()
			const applySpy = vi.spyOn((sut as any).orbRenderer, 'applyLevel')
			const celebrateSpy = vi.spyOn((sut as any).orbRenderer, 'celebrate')
			const landingSpy = vi.spyOn((sut as any).audio, 'playLanding')

			;(sut as any).onAbsorbComplete(200)

			// First genuine follow this session grows the orb to stage 1 and celebrates.
			expect(applySpy).toHaveBeenCalledWith(1)
			expect(celebrateSpy).toHaveBeenCalledTimes(1)
			expect(celebrateSpy).toHaveBeenCalledWith(200)
			expect(landingSpy).toHaveBeenCalledWith(200)

			;(sut as any).onAbsorbComplete(120)

			// Second follow advances to stage 2 — gradual, session-scoped growth.
			expect(applySpy).toHaveBeenCalledWith(2)
			expect(celebrateSpy).toHaveBeenCalledTimes(2)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Unfollow an artist"
		it('does not shrink the orb when the follow count drops', async () => {
			await sut.attached()
			const applySpy = vi.spyOn((sut as any).orbRenderer, 'applyLevel')
			;(sut as any).onAbsorbComplete(200)
			expect(applySpy).toHaveBeenLastCalledWith(1)
			applySpy.mockClear()

			sut.followedCount = 0

			expect(applySpy).not.toHaveBeenCalled()
		})
	})

	describe('spawnAndAbsorbAfterSearch', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Similar artist spawning after search follow"
		it('absorbs from the horizontal centre, 17% from the top, and asks for similar artists at once', async () => {
			await sut.attached()
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				cb(0)
				return 0
			})
			const absorptionSpy = vi.spyOn(
				(sut as any).absorptionAnimator,
				'startAbsorption',
			)
			const completed = vi.spyOn(sut as any, 'onAbsorbComplete')
			// What had happened when the request for similar artists went out.
			let atRequest: { started: number; completed: number } | null = null
			vi.mocked(mockElement.dispatchEvent).mockImplementation((event) => {
				dispatchedEvents.push(event as CustomEvent)
				if (event.type === 'need-more-bubbles') {
					atRequest = {
						started: absorptionSpy.mock.calls.length,
						completed: completed.mock.calls.length,
					}
				}
				return true
			})

			sut.spawnAndAbsorbAfterSearch(makeArtist('s1', 'Searched'))

			expect(absorptionSpy).toHaveBeenCalledWith(
				's1',
				'Searched',
				200,
				expect.closeTo(102),
				expect.any(Number),
				expect.any(Number),
				expect.any(Number),
				expect.any(Number),
				expect.any(Function),
			)
			// Requested as the absorption starts, not when it completes.
			expect(atRequest).toEqual({ started: 1, completed: 0 })
			// The similar artists spawn from that point: (50 %, 17 %) of the
			// 400 × 600 canvas.
			const more = dispatchedEvents.find((e) => e.type === 'need-more-bubbles')
			expect(more?.detail).toEqual({
				artistId: 's1',
				artistName: 'Searched',
				position: { x: 400 * 0.5, y: expect.closeTo(600 * 0.17) },
			})
		})
	})

	describe('attached() enters dormant', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Initial page load with existing guest data"
		it('seeds the orb dormant (stage 0) regardless of the total follow count, with no celebration', async () => {
			// A returning user already following N artists must still enter Discovery
			// with a dormant orb — the orb activates only via a genuine follow gesture,
			// never from the bound total count on entry.
			sut.followedCount = 5
			const applySpy = vi.spyOn((sut as any).orbRenderer, 'applyLevel')
			const celebrateSpy = vi.spyOn((sut as any).orbRenderer, 'celebrate')

			await sut.attached()

			expect(applySpy).toHaveBeenCalledWith(0)
			expect(applySpy).not.toHaveBeenCalledWith(5)
			expect(celebrateSpy).not.toHaveBeenCalled()
		})
	})

	describe('attached() 0×0 layout deferral (regression #526/#527)', () => {
		it('settles attached() when detached while still waiting for a non-zero size', async () => {
			// Element is 0×0 at attach → attached() awaits a ResizeObserver that never
			// fires here. detaching() must resolve that wait so attached() does not
			// hang forever (leaking the component).
			;(
				mockElement.getBoundingClientRect as ReturnType<typeof vi.fn>
			).mockReturnValue({ width: 0, height: 0, top: 0, left: 0 })
			class MockResizeObserver {
				observe(): void {}
				disconnect(): void {}
				unobserve(): void {}
			}
			vi.stubGlobal('ResizeObserver', MockResizeObserver)
			try {
				const addSpy = vi.spyOn((sut as any).physics, 'addBubbles')
				const attachedPromise = sut.attached()
				sut.detaching()
				await expect(attachedPromise).resolves.toBeUndefined()
				// Bailed via the detached guard — never painted into an uninitialized layer.
				expect(addSpy).not.toHaveBeenCalled()
			} finally {
				vi.unstubAllGlobals()
			}
		})
	})

	describe('a follow absorbed into the orb', () => {
		const BUBBLES = 'components/infrastructure/fan/web/global/artist-bubbles'
		const artist = makeArtist('a1', 'Absorbed')

		type Particle = {
			angle: number
			radius: number
			speed: number
			size: number
			hue: number
			opacity: number
		}
		const orb = () => (sut as any).orbRenderer
		const animator = () => (sut as any).absorptionAnimator
		const particles = (): Particle[] => orb().particles

		/** The hue the bubble is painted with, whatever its name hashes to. */
		const HUE = 100

		/** A tap on a resting bubble at (60, 100), far from the orb. */
		async function tap(): Promise<void> {
			await sut.attached()
			dispatchedEvents.length = 0
			;(sut as any).hueByArtist.set(artist.id, HUE)
			const bubble = {
				body: { position: { x: 60, y: 100 } },
				artist,
				radius: 40,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}
			vi.spyOn((sut as any).physics, 'getBubbleAt').mockReturnValue(bubble)
			vi.spyOn((sut as any).physics, 'removeBubble').mockReturnValue(bubble)
			;(sut as any).handleInteraction(60, 100)
		}

		/** The bubble bursts, then travels to the orb. */
		function absorb(): void {
			;(sut as any).tapEffects.update(1000)
			while (animator().animationCount > 0) animator().update(16)
		}

		/** Where the travelling bubble is drawn, and how large. */
		function travelling(): { x: number; y: number; radius: number } {
			const ctx = createMockCanvasContext()
			animator().render(ctx)
			const [x, y, , , , glow] = vi.mocked(ctx.createRadialGradient).mock
				.calls[0]
			return { x, y, radius: glow / 1.5 }
		}

		it(`@spec ${BUBBLES} "Artist selection bursts then absorbs"`, async () => {
			const burst = vi.spyOn(animator(), 'spawnBurst')
			const start = vi.spyOn(animator(), 'startAbsorption')
			const dissolve = vi.spyOn(animator(), 'spawnDissolveParticles')
			const shockwave = vi.spyOn(orb(), 'spawnShockwave')

			await tap()
			// The third stage turns on the comet trail and the shockwave.
			;(sut as any).activationLevel = 3
			;(sut as any).applyLevel(3)

			// First the burst at the tap point; nothing travels yet.
			expect(start).not.toHaveBeenCalled()
			;(sut as any).tapEffects.update(1000)
			expect(burst.mock.calls[0].slice(0, 2)).toEqual([60, 100])
			expect(burst.mock.invocationCallOrder[0]).toBeLessThan(
				start.mock.invocationCallOrder[0],
			)

			// Then it shrinks along its path to the orb, trailing its colour.
			const target = { x: orb().orbX, y: orb().orbY }
			const from = travelling()
			// 0.84 of the way through, just before it dissolves (the flight starts
			// with a short pull back).
			for (let i = 0; i < 35; i++) animator().update(16)
			const later = travelling()
			const distance = (p: { x: number; y: number }) =>
				Math.hypot(p.x - target.x, p.y - target.y)
			expect(later.radius).toBeLessThan(from.radius)
			expect(distance(later)).toBeLessThan(distance(from))
			expect(animator().getTrailLength(0)).toBeGreaterThan(0)
			expect(dissolve).not.toHaveBeenCalled()
			expect(shockwave).not.toHaveBeenCalled()

			// At the orb it dissolves, and the orb answers in its colour.
			while (animator().animationCount > 0) animator().update(16)
			expect(dissolve).toHaveBeenCalledOnce()
			expect(shockwave).toHaveBeenCalledWith(HUE)
			expect(orb().colorPalette).toContain(HUE)
		})

		it(`@spec ${BUBBLES} "Follow triggers color injection"`, async () => {
			await tap()
			const kept = () =>
				particles().map(({ angle, radius, speed, size, opacity }) => ({
					angle,
					radius,
					speed,
					size,
					opacity,
				}))
			const before = kept()

			absorb()

			const injected = particles().filter((p) => Math.abs(p.hue - HUE) <= 10)
			expect(injected.length).toBeGreaterThanOrEqual(10)
			expect(injected.length).toBeLessThanOrEqual(15)
			expect(kept()).toEqual(before)
		})

		it(`@spec ${BUBBLES} "Hue comes from bubble's existing rendering color"`, async () => {
			const start = vi.spyOn(animator(), 'startAbsorption')
			const celebrate = vi.spyOn(orb(), 'celebrate')

			await tap()
			absorb()

			// 100 is what the bubble was painted with; its name hashes elsewhere.
			expect(artistHue(artist.name)).not.toBe(HUE)
			expect(start.mock.calls[0][7]).toBe(HUE)
			expect(celebrate).toHaveBeenCalledExactlyOnceWith(HUE)
		})
	})
})
