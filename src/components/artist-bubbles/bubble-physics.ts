import type Matter from 'matter-js'

import type { Artist } from '../../entities/artist'
import { MAX_BUBBLES } from '../../services/bubble-invariants'
import {
	type BubbleEntrance,
	entranceDelays,
	type EntranceFrame,
	entranceFrame,
	startEntrance,
} from './bubble-entrance'
import { easeOutBack } from './easing'

/** A physics-enabled bubble wrapping an Artist with position and radius. */
export interface PhysicsBubble {
	body: Matter.Body
	artist: Artist
	radius: number
	scale: number
	opacity: number
	isSpawning: boolean
	spawnProgress: number
	/**
	 * The spawn is a ghost turning into its artist in place: full size from
	 * the start, fading up from the ghost's opacity, instead of the
	 * scale-from-zero pop of a new bubble.
	 */
	revealInPlace?: boolean
	isFadingOut: boolean
	fadeOutProgress: number
	/**
	 * The bleed-in of the first field of a visit while it runs (see
	 * bubble-entrance.ts), absent otherwise. `frame` is how the bubble looks
	 * this frame, for the canvas to draw the glow and the rise.
	 */
	entrance?: BubbleEntrance & { frame?: EntranceFrame }
}

/**
 * Set a bubble's opacity and scale from its entrance clock, and end the
 * entrance once it is over. The clock is advanced by the caller: the physics
 * update, or the canvas for the placeholders drawn before the engine is up.
 */
export function applyEntrance(
	bubble: PhysicsBubble,
	reducedMotion: boolean,
): void {
	const entrance = bubble.entrance
	if (!entrance) return
	const frame = entranceFrame(entrance.clock, reducedMotion)
	if (frame.done) {
		bubble.entrance = undefined
		bubble.opacity = 1
		bubble.scale = 1
		return
	}
	entrance.frame = frame
	bubble.opacity = frame.opacity
	bubble.scale = frame.scale
}

/** A ghost placeholder is drawn at this share of its opacity. */
export const GHOST_OPACITY = 0.35
// An in-place reveal fades from the ghost's opacity to 1 in about 150 ms, so
// the name (drawn above opacity 0.55) shows about 46 ms after the swap.
const REVEAL_IN_PLACE_SPEED = 1 / 150

/** Tap-origin spawns that leave their tap point per frame. */
export const SPAWNS_PER_FRAME = 3
/**
 * Updates between two looks for sleeping bubbles that overlap (about 0.5 s at
 * 60 fps). Matter never separates two sleeping bodies, and a body pushed out
 * of an overlap moves too little to count as moving, so it can fall asleep
 * before the overlap is gone. This happens to a bubble added at a random
 * spawn point inside a full field, such as one an answer brings back after
 * it faded out.
 */
const OVERLAP_CHECK_UPDATES = 30
/**
 * Overlap, as a share of the smaller radius, past which two sleeping bubbles
 * are woken: under the third that counts as one resting on the other. A pair
 * the engine holds just above it is woken at every look and does not move.
 */
const OVERLAP_WAKE_SHARE = 1 / 4
// Matter's default collision mask: collide with every category.
const COLLIDE_WITH_ALL = 0xffffffff

/** Parameters for adding an artist to the physics simulation. */
export interface BubbleArtistParams {
	artist: Artist
	radius: number
	/** Where the body starts; a random spawn point when absent. */
	position?: { x: number; y: number }
	/**
	 * The bleed-in this bubble is already in the middle of (a placeholder drawn
	 * before the engine was up).
	 */
	entrance?: BubbleEntrance
}

/**
 * A random spawn point across the area of a `width` px wide field above its
 * floor at `floorY`, 50 px in from every edge, at every width.
 */
export function randomSpawnPoint(
	width: number,
	floorY: number,
): { x: number; y: number } {
	return {
		x: Math.random() * Math.max(0, width - 100) + 50,
		y: Math.random() * Math.max(0, floorY - 100) + 50,
	}
}

// The physics engine module, imported once per page and shared by every
// BubblePhysics instance. Reset on failure so a later call can retry.
let matterImport: Promise<typeof Matter> | null = null

/**
 * Start downloading the physics engine (memoized). Called from the Discovery
 * route's `loading()` so the chunk loads while the route is composed, before
 * the canvas is attached and sized.
 */
export function preloadPhysics(): Promise<typeof Matter> {
	matterImport ??= import('matter-js').then(
		(m) => m.default,
		(err: unknown) => {
			matterImport = null
			throw err
		},
	)
	return matterImport
}

export class BubblePhysics {
	private Matter: typeof Matter | null = null
	private engine: Matter.Engine | null = null
	private world: Matter.World | null = null
	private walls: Matter.Body[] = []
	private bubbleMap = new Map<string, PhysicsBubble>()

	private fieldWidth = 0
	private fieldHeight = 0
	// The floor no bubble crosses, in px from the field's top.
	private floorY = 0
	private initPromise: Promise<void> | null = null
	private initGeneration = 0
	private fadeOutResolve: (() => void) | null = null
	private fadeOutPendingIds = new Set<string>()
	private bottomWall: Matter.Body | null = null
	private updatesSinceOverlapCheck = 0
	/** Under reduced motion an entrance only fades, and no bubble waits. */
	public reducedMotion = false

	/** The field's size in CSS px, from the last `init`. */
	public get width(): number {
		return this.fieldWidth
	}

	public get height(): number {
		return this.fieldHeight
	}

	/**
	 * Size the field to `width` × `height` with its floor at `floorY` px from
	 * the top. The floor stays there until the next `init`, as the orb grows
	 * (the orb is drawn behind the bubbles).
	 */
	public async init(
		width: number,
		height: number,
		floorY: number,
	): Promise<void> {
		if (this.initPromise) {
			this.fieldWidth = width
			this.fieldHeight = height
			this.floorY = floorY
			return this.initPromise
		}

		this.fieldWidth = width
		this.fieldHeight = height
		this.floorY = floorY
		const gen = ++this.initGeneration
		const promise = (async () => {
			// Lazy-load Matter.js on first init call
			if (!this.Matter) {
				this.Matter = await preloadPhysics()
				this.engine = this.Matter?.Engine.create({
					gravity: { x: 0, y: 0.15, scale: 0.001 },
					// Bubbles at rest sleep and cost the solver nothing until the
					// field changes (see `wakeAll`).
					enableSleeping: true,
				})
				this.world = this.engine.world
			}

			// Use this.fieldWidth/this.fieldHeight so concurrent callers' updates are picked up
			const w = this.fieldWidth
			const h = this.fieldHeight
			const floorY = this.floorY

			for (const wall of this.walls) {
				this.Matter?.Composite.remove(this.world, wall)
			}
			this.walls = []
			this.wakeAll()

			const wallThickness = 50
			this.bottomWall = this.Matter?.Bodies.rectangle(
				w / 2,
				floorY + wallThickness / 2,
				w,
				wallThickness,
				{ isStatic: true },
			)
			this.walls = [
				// Top
				this.Matter?.Bodies.rectangle(
					w / 2,
					-wallThickness / 2,
					w,
					wallThickness,
					{ isStatic: true },
				),
				// Left
				this.Matter?.Bodies.rectangle(
					-wallThickness / 2,
					h / 2,
					wallThickness,
					h,
					{ isStatic: true },
				),
				// Right
				this.Matter?.Bodies.rectangle(
					w + wallThickness / 2,
					h / 2,
					wallThickness,
					h,
					{ isStatic: true },
				),
				// Bottom: the floor
				this.bottomWall,
			]
			if (gen !== this.initGeneration) return
			this.Matter?.Composite.add(this.world, this.walls)
		})().finally(() => {
			if (this.initPromise === promise) {
				this.initPromise = null
			}
		})
		this.initPromise = promise

		return this.initPromise
	}

	/**
	 * Wake every body. Matter wakes a sleeping body only when a moving body hits
	 * it, so after a removal or an addition a bubble at rest could stay floating
	 * where a removed bubble held it up.
	 */
	private wakeAll(): void {
		const sleeping = this.Matter?.Sleeping
		if (!sleeping) return
		for (const b of this.bubbleMap.values()) {
			if (b.body.isSleeping) sleeping.set(b.body, false)
		}
	}

	/**
	 * Wake both bubbles of every pair that overlaps by more than
	 * `OVERLAP_WAKE_SHARE` of the smaller radius while one of them sleeps, so
	 * the engine separates them.
	 */
	private wakeOverlappingSleepers(): void {
		const sleeping = this.Matter?.Sleeping
		if (!sleeping) return
		const bubbles = Array.from(this.bubbleMap.values()).filter(
			(b) => !b.isFadingOut,
		)
		for (let i = 0; i < bubbles.length; i++) {
			const a = bubbles[i]
			for (let j = i + 1; j < bubbles.length; j++) {
				const b = bubbles[j]
				if (!a.body.isSleeping && !b.body.isSleeping) continue
				const gap = Math.hypot(
					a.body.position.x - b.body.position.x,
					a.body.position.y - b.body.position.y,
				)
				const overlap = a.radius + b.radius - gap
				if (overlap > Math.min(a.radius, b.radius) * OVERLAP_WAKE_SHARE) {
					sleeping.set(a.body, false)
					sleeping.set(b.body, false)
				}
			}
		}
	}

	/**
	 * Move every bubble back inside the walls after the field changed size, so a
	 * shorter field never leaves bubbles under the floor or past a
	 * side wall, where they would be stuck out of sight.
	 */
	public keepBubblesInside(): void {
		if (!this.Matter || !this.bottomWall) return
		// The floor's top edge: its centre less half the wall thickness (50).
		const floor = this.bottomWall.position.y - 25
		for (const { body, radius } of this.bubbleMap.values()) {
			const x = Math.min(
				Math.max(body.position.x, radius),
				this.fieldWidth - radius,
			)
			const y = Math.min(Math.max(body.position.y, radius), floor - radius)
			if (x !== body.position.x || y !== body.position.y) {
				this.Matter.Body.setPosition(body, { x, y })
				this.Matter.Body.setVelocity(body, { x: 0, y: 0 })
			}
		}
	}

	/**
	 * Add artist bodies to the simulation. Returns the number of artists that
	 * could not be added because the live-body ceiling was reached; callers
	 * SHOULD log a non-zero return rather than treat it as success. The cap
	 * counts only live (non-fading-out) bodies: bodies mid-fade-out are about to
	 * be removed and MUST NOT block new members, otherwise a background refresh
	 * that replaces the field silently shrinks it (real vs rendered divergence).
	 *
	 * With `opts.entrance` the new bubbles bleed in, in a scattered order
	 * (bubble-entrance.ts), instead of appearing in one frame: this is for the
	 * first field of a visit only. A bubble that arrives with an entrance of
	 * its own (`params.entrance`) keeps that one.
	 */
	public addBubbles(
		params: BubbleArtistParams[],
		opts?: { entrance?: boolean },
	): number {
		// Never create bodyless bubbles: if init has not run yet (Matter/world not
		// loaded — e.g. `attached()`/`artistsChanged` firing before the canvas has a
		// non-zero layout), skip. The canvas re-paints once `init()` completes.
		if (!this.Matter || !this.world) return 0
		if (params.length > 0) this.wakeAll()
		let dropped = 0
		const delays = entranceDelays(params.length, this.reducedMotion)
		for (const [index, param] of params.entries()) {
			const { artist, radius, position } = param
			const id = artist.id
			if (!id || this.bubbleMap.has(id)) continue
			if (this.liveBubbleCount() >= MAX_BUBBLES) {
				// Hard safety ceiling. The field owner guarantees the target is within
				// capacity, so reaching this means an upstream cap failed — surface it
				// via the return value instead of silently dropping a target member.
				dropped++
				continue
			}

			const { x, y } =
				position ?? randomSpawnPoint(this.fieldWidth, this.floorY)
			const body = this.Matter?.Bodies.circle(x, y, radius, {
				restitution: 0.6,
				friction: 0.1,
				frictionAir: 0.02,
				density: 0.001,
			})

			this.Matter?.Composite.add(this.world, body)
			// Instant appearance — cached re-entry bubbles must paint immediately
			// with no delay. The first field of a visit bleeds in (`entrance`); the
			// pop-in animation is reserved for revealGhostBubbles (ghost→real swap)
			// and spawnBubblesAt (tap flow).
			const entrance =
				param.entrance ??
				(opts?.entrance ? startEntrance(delays[index]) : undefined)
			const bubble: PhysicsBubble = {
				body,
				artist,
				radius,
				scale: 1,
				opacity: 1,
				isSpawning: false,
				spawnProgress: 1,
				isFadingOut: false,
				fadeOutProgress: 0,
			}
			if (entrance) this.enter(bubble, entrance)
			this.bubbleMap.set(id, bubble)
		}
		return dropped
	}

	/** Start `bubble`'s entrance: unseen until its turn. */
	private enter(bubble: PhysicsBubble, entrance: BubbleEntrance): void {
		bubble.entrance = { clock: entrance.clock }
		applyEntrance(bubble, this.reducedMotion)
	}

	/**
	 * Count bodies that are live (not fading out). This is the capacity-relevant
	 * count: fading-out bodies are transient and excluded so they do not block
	 * replacements during a field refresh.
	 */
	private liveBubbleCount(): number {
		let count = 0
		for (const bubble of this.bubbleMap.values()) {
			if (!bubble.isFadingOut) count++
		}
		return count
	}

	/**
	 * Reconcile the rendered bodies to match a target field: keep bodies whose
	 * artist is still in the target, fade out bodies no longer in it, and add
	 * bodies for new target artists (reusing ghost placeholders in-place when
	 * present for a smooth reveal). The physics layer applies NO policy —
	 * deduplication, followed-exclusion, and the 50-bubble cap are the field
	 * owner's responsibility; the target is assumed already within capacity.
	 * Returns the number of target artists dropped by the hard safety ceiling
	 * (0 in normal operation).
	 *
	 * `opts.placements` carries spawn-origin hints (from a tap top-up): a new
	 * target id present in the map is spawned FROM that point with the pop-outward
	 * animation instead of the instant random placement. This keeps a SINGLE path
	 * into physics (reconcile) with no ordering contract — the field owner sets
	 * the placements alongside the field, so the tap-origin animation is preserved
	 * without a separate `spawnBubblesAt` call racing the field reassignment.
	 *
	 * `opts.keepGhosts` is for a field that still holds ghost placeholders (a
	 * progressive cold-visit reveal): `target` lists only its real members, the
	 * new ones take ghost slots in place, and ghost bodies left without an artist
	 * are kept instead of faded out. Without it, leftover ghosts fade out.
	 */
	public reconcile(
		target: BubbleArtistParams[],
		opts?: {
			placements?: ReadonlyMap<string, { x: number; y: number }>
			keepGhosts?: boolean
			/** The first field of the visit: new bubbles bleed in. */
			entrance?: boolean
		},
	): number {
		const paramsById = new Map<string, BubbleArtistParams>()
		for (const p of target) {
			if (p.artist.id) paramsById.set(p.artist.id, p)
		}

		// Reconcile existing bodies: revive a target member that is mid-fade (it was
		// removed then re-added within the ~300ms fade window, e.g. a reset
		// that lists it again) so it is retained instead of silently disappearing when the fade
		// completes; fade out real bodies no longer in the target.
		// A queued tap-origin spawn no longer in the target never enters.
		for (const id of this.queuedSpawns.keys()) {
			if (!paramsById.has(id)) this.queuedSpawns.delete(id)
		}
		for (const [id, bubble] of this.bubbleMap) {
			if (id.startsWith('__ghost__')) continue
			if (paramsById.has(id)) {
				if (bubble.isFadingOut) this.reviveBubble(id, bubble)
			} else if (!bubble.isFadingOut) {
				this.fadeOutBubble(id)
			}
		}

		// Reuse ghost placeholders in-place (smooth cold-visit reveal); returns
		// target artists that had no ghost slot and are not already rendered.
		const overflow = this.revealGhostBubbles(
			target.map((p) => p.artist),
			{ keepLeftover: opts?.keepGhosts ?? false },
		)

		const placements = opts?.placements
		const instantParams: BubbleArtistParams[] = []
		for (const artist of overflow) {
			const p = paramsById.get(artist.id)
			if (!p) continue
			// Already waiting to pop out of an earlier tap point.
			if (this.queuedSpawns.has(artist.id)) continue
			const pos = placements?.get(artist.id)
			if (pos) {
				// Tap-origin add: pop outward from the tap point (spawn animation),
				// queued so a few leave the point per frame (see `update`).
				this.queuedSpawns.set(artist.id, { params: p, x: pos.x, y: pos.y })
			} else {
				instantParams.push(p)
			}
		}
		return this.addBubbles(instantParams, { entrance: opts?.entrance })
	}

	/**
	 * Pop bubbles out of a tap point. Capped against live bodies like
	 * `addBubbles`; returns how many the ceiling refused.
	 */
	public spawnBubblesAt(
		params: BubbleArtistParams[],
		fromX: number,
		fromY: number,
	): number {
		// Skip if init has not run yet — never store a bodyless bubble (see addBubbles).
		if (!this.Matter || !this.world) return 0
		if (params.length > 0) this.wakeAll()
		let dropped = 0
		for (const { artist, radius } of params) {
			const id = artist.id
			if (!id || this.bubbleMap.has(id)) continue
			if (this.liveBubbleCount() >= MAX_BUBBLES) {
				// The same hard ceiling as addBubbles, reported the same way.
				dropped++
				continue
			}

			const body = this.Matter?.Bodies.circle(fromX, fromY, radius, {
				restitution: 0.6,
				friction: 0.1,
				frictionAir: 0.02,
				density: 0.001,
			})

			// Apply outward force for "pop" effect
			const angle = Math.random() * Math.PI * 2
			const force = 0.002 + Math.random() * 0.003
			this.Matter?.Body.applyForce(body, body.position, {
				x: Math.cos(angle) * force,
				y: Math.sin(angle) * force,
			})

			this.Matter?.Composite.add(this.world, body)
			this.bubbleMap.set(id, {
				body,
				artist,
				radius,
				scale: 0,
				opacity: 0,
				isSpawning: true,
				spawnProgress: 0,
				isFadingOut: false,
				fadeOutProgress: 0,
			})
		}
		return dropped
	}

	/**
	 * Tap-origin spawns not yet in the world, in arrival order. `update` lets
	 * `SPAWNS_PER_FRAME` of them leave their tap point per frame, so 30 bodies
	 * never overlap on one point in one solver step.
	 */
	private readonly queuedSpawns = new Map<
		string,
		{ params: BubbleArtistParams; x: number; y: number }
	>()

	/** Whether tap-origin spawns are still waiting to enter the world. */
	public get hasPendingSpawns(): boolean {
		return this.queuedSpawns.size > 0
	}

	/** The bubbles queued to pop out of a tap point, not in the world yet. */
	public pendingSpawnParams(): BubbleArtistParams[] {
		return Array.from(this.queuedSpawns.values(), (q) => q.params)
	}

	public removeBubble(artistId: string): PhysicsBubble | undefined {
		const bubble = this.bubbleMap.get(artistId)
		if (!bubble) return undefined

		this.Matter?.Composite.remove(this.world, bubble.body)
		this.bubbleMap.delete(artistId)
		this.wakeAll()
		return bubble
	}

	public fadeOutBubble(artistId: string): void {
		const bubble = this.bubbleMap.get(artistId)
		if (!bubble || bubble.isFadingOut) return
		bubble.isFadingOut = true
		bubble.fadeOutProgress = 0
		if (bubble.entrance) {
			// Leaving while it bleeds in: fade out from what is shown.
			bubble.fadeOutProgress = 1 - bubble.opacity
			bubble.entrance = undefined
			bubble.scale = 1
		}
		// A fading bubble no longer pushes the others, and those it held up fall.
		bubble.body.collisionFilter.mask = 0
		this.wakeAll()
	}

	/**
	 * Cancel an in-progress fade-out so a body that re-entered the target within
	 * the fade window is kept instead of being deleted by `update()` when the fade
	 * completes. Also releases the id from any pending `fadeOutBubbles` promise.
	 */
	private reviveBubble(artistId: string, bubble: PhysicsBubble): void {
		bubble.isFadingOut = false
		bubble.fadeOutProgress = 0
		bubble.opacity = 1
		bubble.body.collisionFilter.mask = COLLIDE_WITH_ALL
		this.wakeAll()
		if (
			this.fadeOutPendingIds.delete(artistId) &&
			this.fadeOutPendingIds.size === 0 &&
			this.fadeOutResolve
		) {
			this.fadeOutResolve()
			this.fadeOutResolve = null
		}
	}

	public fadeOutBubbles(artistIds: string[]): Promise<void> {
		if (artistIds.length === 0) return Promise.resolve()
		// Only track IDs that actually exist in the physics engine
		const validIds: string[] = []
		for (const id of artistIds) {
			if (this.bubbleMap.has(id)) {
				this.fadeOutBubble(id)
				validIds.push(id)
			}
		}
		if (validIds.length === 0) return Promise.resolve()
		return new Promise<void>((resolve) => {
			this.fadeOutResolve = resolve
			this.fadeOutPendingIds = new Set(validIds)
		})
	}

	/** The bubble hit at (`x`, `y`), each taken where `positionOf` shows it. */
	public getBubbleAt(
		x: number,
		y: number,
		positionOf?: (bubble: PhysicsBubble) => { x: number; y: number },
	): PhysicsBubble | undefined {
		return findClosestBubble(
			Array.from(this.bubbleMap.values()),
			x,
			y,
			positionOf,
		)
	}

	/**
	 * Advance one frame. `delta` steps the physics engine and should be capped
	 * by the caller so a long frame cannot make bodies explode. `animDelta` is
	 * the real elapsed time and drives the spawn and fade-out progress, so a
	 * revealed name becomes readable on real time at any frame rate. Returns how
	 * many queued tap-origin spawns the 50-body ceiling refused.
	 */
	public update(delta: number, animDelta = delta): number {
		const dropped = this.releaseQueuedSpawns()
		this.Matter?.Engine.update(this.engine, delta)
		if (++this.updatesSinceOverlapCheck >= OVERLAP_CHECK_UPDATES) {
			this.updatesSinceOverlapCheck = 0
			this.wakeOverlappingSleepers()
		}

		const FADE_OUT_SPEED = 0.0033 // ~300ms to complete

		for (const bubble of this.bubbleMap.values()) {
			const id = bubble.artist.id
			if (bubble.entrance) {
				bubble.entrance.clock += animDelta
				applyEntrance(bubble, this.reducedMotion)
			} else if (bubble.isSpawning) {
				if (bubble.revealInPlace) {
					bubble.spawnProgress = Math.min(
						1,
						bubble.spawnProgress + animDelta * REVEAL_IN_PLACE_SPEED,
					)
					bubble.scale = 1
					bubble.opacity =
						GHOST_OPACITY + (1 - GHOST_OPACITY) * bubble.spawnProgress
				} else {
					bubble.spawnProgress = Math.min(
						1,
						bubble.spawnProgress + animDelta * 0.003,
					)
					bubble.scale = easeOutBack(bubble.spawnProgress)
					// Quadratic ease-in so color/text bleeds in gently during the second
					// half of the spawn rather than appearing abruptly with the circle.
					bubble.opacity = bubble.spawnProgress * bubble.spawnProgress
				}
				if (bubble.spawnProgress >= 1) {
					bubble.isSpawning = false
					bubble.revealInPlace = false
					bubble.scale = 1
					bubble.opacity = 1
				}
			} else if (bubble.isFadingOut) {
				bubble.fadeOutProgress = Math.min(
					1,
					bubble.fadeOutProgress + animDelta * FADE_OUT_SPEED,
				)
				bubble.opacity = 1 - bubble.fadeOutProgress
				if (bubble.fadeOutProgress >= 1) {
					this.Matter?.Composite.remove(this.world, bubble.body)
					this.bubbleMap.delete(id)
					this.fadeOutPendingIds.delete(id)
					if (this.fadeOutPendingIds.size === 0 && this.fadeOutResolve) {
						this.fadeOutResolve()
						this.fadeOutResolve = null
					}
				}
			}
		}
		return dropped
	}

	/**
	 * Let the next few queued tap-origin spawns leave their tap point. Returns
	 * how many the 50-body ceiling refused.
	 */
	private releaseQueuedSpawns(): number {
		if (this.queuedSpawns.size === 0) return 0
		let released = 0
		let dropped = 0
		for (const [id, q] of this.queuedSpawns) {
			if (released >= SPAWNS_PER_FRAME) break
			this.queuedSpawns.delete(id)
			dropped += this.spawnBubblesAt([q.params], q.x, q.y)
			released++
		}
		return dropped
	}

	public getBubbles(): PhysicsBubble[] {
		return Array.from(this.bubbleMap.values())
	}

	public getBubbleEntries(): IterableIterator<[string, PhysicsBubble]> {
		return this.bubbleMap.entries()
	}

	public get bubbleCount(): number {
		return this.bubbleMap.size
	}

	/**
	 * Swap ghost placeholder bodies in-place for real artist data.
	 * The physics body (position, velocity, radius) is preserved so the bubble
	 * stays exactly where it is. Artists already rendered keep their own body.
	 * Returns new real artists that had no ghost to occupy. Ghost bodies left
	 * over fade out, unless `opts.keepLeftover` keeps them for later artists.
	 */
	public revealGhostBubbles(
		realArtists: Artist[],
		opts?: { keepLeftover?: boolean },
	): Artist[] {
		const ghostIds = Array.from(this.bubbleMap.entries())
			.filter(([id, b]) => id.startsWith('__ghost__') && !b.isFadingOut)
			.map(([id]) => id)
		const newArtists = realArtists.filter((a) => !this.bubbleMap.has(a.id))
		const overflow: Artist[] = []
		for (let i = 0; i < newArtists.length; i++) {
			const artist = newArtists[i]
			const ghostId = ghostIds[i]
			if (!ghostId) {
				overflow.push(artist)
				continue
			}
			const bubble = this.bubbleMap.get(ghostId)
			if (!bubble) continue
			this.bubbleMap.delete(ghostId)
			// Swap artist reference in place — physics position/velocity unchanged.
			// The bubble is already on screen, so it stays full size and fades up
			// from the ghost's opacity: the name shows within a few frames instead
			// of after a scale-from-zero pop.
			bubble.artist = artist
			// A ghost still bleeding in keeps its entrance: the artist arrives on
			// the same schedule instead of popping in.
			if (!bubble.entrance) {
				bubble.isSpawning = true
				bubble.revealInPlace = true
				bubble.spawnProgress = 0
				bubble.scale = 1
				bubble.opacity = GHOST_OPACITY
			}
			this.bubbleMap.set(artist.id, bubble)
		}
		// Fade out any ghost bodies left over (more ghosts than real artists).
		if (!opts?.keepLeftover) {
			for (let i = newArtists.length; i < ghostIds.length; i++) {
				this.fadeOutBubble(ghostIds[i])
			}
		}
		return overflow
	}

	public reset(): void {
		if (this.Matter && this.world) {
			this.Matter.Composite.clear(this.world, false)
		}
		this.bubbleMap.clear()
		this.queuedSpawns.clear()
		this.walls = []
		this.initGeneration++
		this.initPromise = null
	}

	public destroy(): void {
		if (this.Matter && this.engine && this.world) {
			this.Matter.Engine.clear(this.engine)
			this.Matter.Composite.clear(this.world, false)
		}
		this.bubbleMap.clear()
		this.queuedSpawns.clear()
		this.walls = []
		this.initPromise = null
	}
}

/**
 * Find the bubble whose center, as `positionOf` shows it, is closest to the
 * given point,
 * among those whose hit radius contains the point.
 * Excludes ghost placeholders, fading-out bubbles, zero-scale bubbles and
 * bubbles of the first field that have not appeared yet (the entrance's turn
 * has not come, or only its glow shows): the fan cannot see them to tap them.
 */
export function findClosestBubble(
	bubbles: readonly PhysicsBubble[],
	x: number,
	y: number,
	positionOf: (bubble: PhysicsBubble) => { x: number; y: number } = (b) =>
		b.body.position,
): PhysicsBubble | undefined {
	let closest: PhysicsBubble | undefined
	let closestDist = Number.POSITIVE_INFINITY

	for (const bubble of bubbles) {
		if (bubble.isFadingOut || bubble.artist.isGhost) continue
		if (bubble.entrance && bubble.opacity <= 0.01) continue
		const hitRadius = bubble.radius * bubble.scale
		if (hitRadius <= 0) continue

		const pos = positionOf(bubble)
		const dx = pos.x - x
		const dy = pos.y - y
		const dist = Math.sqrt(dx * dx + dy * dy)
		if (dist <= hitRadius && dist < closestDist) {
			closest = bubble
			closestDist = dist
		}
	}
	return closest
}
