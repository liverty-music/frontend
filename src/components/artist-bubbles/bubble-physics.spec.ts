// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Artist } from '../../entities/artist'
import { MAX_BUBBLES } from '../../services/bubble-invariants'
import type { BubbleArtistParams, PhysicsBubble } from './bubble-physics'
import {
	BubblePhysics,
	findClosestBubble,
	randomSpawnPoint,
	SPAWNS_PER_FRAME,
} from './bubble-physics'
import { fieldLayout } from './field-layout'

function mockBubble(
	id: string,
	x: number,
	y: number,
	radius: number,
	scale = 1,
	isFadingOut = false,
): PhysicsBubble {
	return {
		body: { position: { x, y } },
		artist: { id, name: id, mbid: '' },
		radius,
		scale,
		opacity: isFadingOut ? 0.5 : 1,
		isSpawning: false,
		spawnProgress: 1,
		isFadingOut,
		fadeOutProgress: 0,
	} as PhysicsBubble
}

describe('findClosestBubble', () => {
	it('skips a bubble of the first field that has not appeared yet', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
		const waiting = mockBubble('A', 100, 100, 40)
		waiting.entrance = { clock: -300 }
		waiting.opacity = 0
		expect(findClosestBubble([waiting], 100, 100)).toBeUndefined()
		// Once its body shows, it can be tapped.
		waiting.entrance = { clock: 400 }
		waiting.opacity = 0.4
		expect(findClosestBubble([waiting], 100, 100)?.artist.id).toBe('A')
	})

	it('returns the bubble when tap is inside its radius', () => {
		const a = mockBubble('A', 100, 100, 40)
		expect(findClosestBubble([a], 100, 100)?.artist.id).toBe('A')
	})

	it('returns the bubble when tap is at the edge of radius', () => {
		const a = mockBubble('A', 100, 100, 40)
		expect(findClosestBubble([a], 139, 100)?.artist.id).toBe('A')
	})

	it('returns undefined when tap is outside radius', () => {
		const a = mockBubble('A', 100, 100, 40)
		expect(findClosestBubble([a], 141, 100)).toBeUndefined()
	})

	it('returns the closest bubble when two overlap at tap point', () => {
		// A at x=100, B at x=130, both r=40 → overlap zone around x=110-130
		const a = mockBubble('A', 100, 100, 40)
		const b = mockBubble('B', 130, 100, 40)
		// Tap at x=118 → dist to A=18, dist to B=12 → B is closer
		expect(findClosestBubble([a, b], 118, 100)?.artist.id).toBe('B')
	})

	it('returns the closest among three densely packed bubbles', () => {
		const a = mockBubble('A', 100, 100, 40)
		const b = mockBubble('B', 110, 100, 35)
		const c = mockBubble('C', 90, 110, 30)
		// Tap at (105, 105): dist to A=~7.07, B=~7.07, C=~15.8
		// Both A and B are within radius, but B has r=35 so check hit:
		// dist to B center = sqrt(25+25)=~7.07 <= 35 ✓
		// dist to A center = sqrt(25+25)=~7.07 <= 40 ✓
		// Both hit, equal distance → first found wins (A), but let's use a clearer case
		// Tap at (108, 100): dist to A=8, dist to B=2 → B is closer
		expect(findClosestBubble([a, b, c], 108, 100)?.artist.id).toBe('B')
	})

	it('excludes fading-out bubbles', () => {
		const a = mockBubble('A', 100, 100, 40, 1, true)
		expect(findClosestBubble([a], 100, 100)).toBeUndefined()
	})

	it('excludes bubbles with scale=0', () => {
		const a = mockBubble('A', 100, 100, 40, 0)
		expect(findClosestBubble([a], 100, 100)).toBeUndefined()
	})

	it('respects scale factor for hit radius', () => {
		const a = mockBubble('A', 100, 100, 40, 0.5) // hit radius = 20
		// Tap at (119, 100) → dist=19 <= 20 ✓
		expect(findClosestBubble([a], 119, 100)?.artist.id).toBe('A')
		// Tap at (121, 100) → dist=21 > 20 ✗
		expect(findClosestBubble([a], 121, 100)).toBeUndefined()
	})

	it('returns undefined for empty array', () => {
		expect(findClosestBubble([], 100, 100)).toBeUndefined()
	})
})

function artist(id: string): Artist {
	return { id, name: id, mbid: '' }
}

function params(ids: string[]): BubbleArtistParams[] {
	return ids.map((id) => ({ artist: artist(id), radius: 30 }))
}

function ids(prefix: string, n: number): string[] {
	return Array.from({ length: n }, (_, i) => `${prefix}${i}`)
}

/** Every body's artist id, fading or not: the physics projection itself. */
function bodyIds(physics: BubblePhysics): string[] {
	return physics
		.getBubbles()
		.map((b) => b.artist.id)
		.sort()
}

function liveIds(physics: BubblePhysics): string[] {
	return physics
		.getBubbles()
		.filter((b) => !b.isFadingOut)
		.map((b) => b.artist.id)
		.sort()
}

/** A seeded stand-in for Math.random (mulberry32), so spawn points repeat. */
function seededRandom(seed: number): () => number {
	let a = seed
	return () => {
		a = (a + 0x6d2b79f5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

// Physics only creates bodies after init() loads Matter — addBubbles/spawnBubblesAt
// no-op before then (they must never store bodyless bubbles).
// A 400 × 600 field with its floor's top edge at y = 470.
const FLOOR_Y = 470

async function mkPhysics(): Promise<BubblePhysics> {
	const physics = new BubblePhysics()
	await physics.init(400, 600, FLOOR_Y)
	return physics
}

describe('BubblePhysics.reconcile', () => {
	afterEach(() => {
		vi.restoreAllMocks()
	})

	// @spec components/infrastructure/fan/web/route/discovery "Reconcile to a target list"
	it('adds new target artists and fades out stale ones', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a', 'b', 'c']))

		const dropped = physics.reconcile(params(['b', 'c', 'd']))

		expect(dropped).toBe(0)
		expect(liveIds(physics)).toEqual(['b', 'c', 'd'])
		const stale = physics.getBubbles().find((b) => b.artist.id === 'a')
		expect(stale?.isFadingOut).toBe(true)
		// Once the fade ends the body set is exactly the target.
		physics.update(1000)
		expect(bodyIds(physics)).toEqual(['b', 'c', 'd'])
	})

	it('keeps matching bodies in place without recreating them', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a', 'b']))
		const before = physics.getBubbles().find((b) => b.artist.id === 'a')

		physics.reconcile(params(['a', 'b']))

		const after = physics.getBubbles().find((b) => b.artist.id === 'a')
		expect(after).toBe(before)
		expect(liveIds(physics)).toEqual(['a', 'b'])
	})

	// @spec components/infrastructure/fan/web/route/discovery "Stale bodies removed on artist set replacement"
	// @spec components/infrastructure/fan/web/route/discovery "Background refresh preserves render parity"
	it('preserves render parity across a background refresh to a disjoint field', async () => {
		const physics = await mkPhysics()
		// Cache paint: 41 real bodies.
		physics.addBubbles(params(ids('old', 41)))
		expect(liveIds(physics)).toHaveLength(41)

		// Background load replaces the field with a disjoint 33-artist set.
		const dropped = physics.reconcile(params(ids('new', 33)))

		// Regression: the 33 new members must NOT be dropped by the 41 still-fading
		// bodies (the prod bug rendered only 16 of 33).
		expect(dropped).toBe(0)
		expect(liveIds(physics)).toEqual(ids('new', 33).sort())

		// After fades flush, exactly the target remains — full render parity.
		physics.update(1000)
		expect(physics.bubbleCount).toBe(33)
		expect(bodyIds(physics)).toEqual(ids('new', 33).sort())
	})

	// @spec components/infrastructure/fan/web/route/discovery "Eviction synchronizes pool and physics"
	it('fades out the shown bubbles pushed past the count by newcomers put first', async () => {
		const physics = await mkPhysics()
		// The field shows its first 30 members.
		physics.addBubbles(params(ids('old', 30)))

		// 10 newcomers go first: old20..old29 are no longer among the shown 30.
		const shown = [...ids('new', 10), ...ids('old', 20)]
		const dropped = physics.reconcile(params(shown))

		expect(dropped).toBe(0)
		const fading = physics
			.getBubbles()
			.filter((b) => b.isFadingOut)
			.map((b) => b.artist.id)
			.sort()
		expect(fading).toEqual(ids('old', 30).slice(20).sort())
		physics.update(1000)
		expect(physics.bubbleCount).toBe(30)
		expect(bodyIds(physics)).toEqual([...shown].sort())
	})

	it('revives a mid-fade target member re-added within the fade window instead of dropping it', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a', 'b']))

		// reconcile #1: 'a' leaves the target and starts fading (still in bubbleMap).
		physics.reconcile(params(['b']))
		const fading = physics.getBubbles().find((x) => x.artist.id === 'a')
		expect(fading?.isFadingOut).toBe(true)

		// reconcile #2 within the fade window: 'a' is back — it must be revived in
		// place, not skipped and later deleted by update() (silent divergence).
		const dropped = physics.reconcile(params(['a', 'b']))
		expect(dropped).toBe(0)
		const revived = physics.getBubbles().find((x) => x.artist.id === 'a')
		expect(revived).toBe(fading)
		expect(revived?.isFadingOut).toBe(false)

		// After fades flush, 'a' survives in the field.
		physics.update(1000)
		expect(liveIds(physics)).toEqual(['a', 'b'])
	})

	// @spec components/infrastructure/fan/web/route/discovery "Fading-out bodies do not block replacements"
	it('does not let fading-out bodies block replacements up to the cap', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(ids('old', MAX_BUBBLES)))

		const dropped = physics.reconcile(params(ids('new', MAX_BUBBLES)))

		expect(dropped).toBe(0)
		expect(liveIds(physics)).toHaveLength(MAX_BUBBLES)
		physics.update(1000)
		expect(physics.bubbleCount).toBe(MAX_BUBBLES)
	})

	it('spawns a placed new target from its placement point with the pop animation', async () => {
		// Where 'a' starts and the pop force of 'b' are random draws; fix them so
		// the distance checked below does not depend on them ('a' landing next to
		// the tap point would push 'b' off it).
		vi.spyOn(Math, 'random').mockReturnValue(0.5)
		const physics = await mkPhysics()
		physics.addBubbles(params(['a']))

		// 'b' is added with a placement hint (a tap top-up); it must spawn (scale
		// from zero) from the given point rather than appear instantly at random.
		physics.reconcile(params(['a', 'b']), {
			placements: new Map([['b', { x: 123, y: 45 }]]),
		})
		// Queued: it leaves the tap point on the next update.
		expect(physics.pendingSpawnParams().map((p) => p.artist.id)).toEqual(['b'])
		physics.update(16)

		const b = physics.getBubbles().find((x) => x.artist.id === 'b')
		expect(b?.isSpawning).toBe(true)
		// One step from the tap point, pushed outward by a random force.
		const { x, y } = b?.body.position ?? { x: 0, y: 0 }
		expect(Math.hypot(x - 123, y - 45)).toBeLessThan(15)
		// An unplaced add stays instant (no spawn animation).
		const a = physics.getBubbles().find((x) => x.artist.id === 'a')
		expect(a?.isSpawning).toBe(false)
	})
})

describe('randomSpawnPoint', () => {
	afterEach(() => vi.restoreAllMocks())

	/** The lowest point a bubble can spawn at, with Math.random at its top. */
	function lowest(width: number, floorY: number): number {
		vi.spyOn(Math, 'random').mockReturnValue(0.999999)
		return randomSpawnPoint(width, floorY).y
	}

	it('spawns across the area above the floor at every width', () => {
		// 50 px above the floor, whatever the width.
		expect(lowest(375, 400)).toBeCloseTo(350, 2)
		expect(lowest(412, 400)).toBeCloseTo(350, 2)
	})
})

describe('the bubble floor', () => {
	const floorTop = (p: BubblePhysics) =>
		(p as any).bottomWall.bounds.min.y as number

	it('puts the floor where it is told', async () => {
		const physics = await mkPhysics()
		expect(floorTop(physics)).toBe(FLOOR_Y)
	})

	// @spec components/infrastructure/fan/web/global/artist-bubbles "The floor moves with the field's size"
	it('sets the floor again for a new field size, and moves bubbles below it back above', async () => {
		const physics = await mkPhysics()
		physics.addBubbles([
			{ artist: artist('low'), radius: 40, position: { x: 200, y: 420 } },
		])

		// The field gets shorter: its floor rises to y = 300.
		await physics.init(400, 450, 300)
		physics.keepBubblesInside()

		expect(floorTop(physics)).toBe(300)
		const [low] = physics.getBubbles()
		expect(low.body.position.y).toBeLessThanOrEqual(300 - 40)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Realistic bubble physics"
	it('lets bubbles fall under gravity, collide and come to rest on the floor', async () => {
		const physics = await mkPhysics()
		physics.addBubbles([
			{ artist: artist('a'), radius: 40, position: { x: 200, y: 100 } },
			{ artist: artist('b'), radius: 40, position: { x: 210, y: 200 } },
		])
		for (let i = 0; i < 1500; i++) physics.update(16)
		const [a, b] = physics.getBubbles()
		const gap = Math.hypot(
			a.body.position.x - b.body.position.x,
			a.body.position.y - b.body.position.y,
		)
		// They touched and did not pass through each other.
		expect(gap).toBeGreaterThanOrEqual(80 - 2)
		for (const bubble of [a, b]) {
			expect(bubble.body.position.y).toBeLessThanOrEqual(FLOOR_Y - 40 + 2)
		}
	})
})

describe('a field laid out for its size', () => {
	// @spec components/infrastructure/fan/web/route/discovery "A tall phone shows about 30 bubbles"
	afterEach(() => vi.restoreAllMocks())

	// Seeded so the spawn points repeat; 50 seeds passed when it was written.
	it('rests the bubbles a 412 × 578 field shows without one on top of another', async () => {
		vi.spyOn(Math, 'random').mockImplementation(seededRandom(1))
		const { floorY, displayCount } = fieldLayout(412, 578, 16)
		expect(displayCount).toBe(30)
		const physics = new BubblePhysics()
		await physics.init(412, 578, floorY)
		// Bubble radii spread evenly over the 30 to 45 px range.
		physics.addBubbles(
			ids('t', displayCount).map((id, i) => ({
				artist: artist(id),
				radius: 30 + (15 * i) / (displayCount - 1),
			})),
		)
		for (let i = 0; i < 3000; i++) physics.update(16)

		// In a pile the engine lets touching bodies sink into each other by up
		// to about 9 px (measured over many runs), so two bubbles may touch
		// edges. Resting on top of another is an overlap of a third of the
		// smaller radius or more: the old 50 bubbles in this field reached 36 px.
		const bubbles = physics.getBubbles()
		for (let i = 0; i < bubbles.length; i++) {
			for (let j = i + 1; j < bubbles.length; j++) {
				const a = bubbles[i]
				const b = bubbles[j]
				const gap = Math.hypot(
					a.body.position.x - b.body.position.x,
					a.body.position.y - b.body.position.y,
				)
				const overlap = a.radius + b.radius - gap
				expect(overlap).toBeLessThan(Math.min(a.radius, b.radius) / 3)
			}
		}
		for (const b of bubbles) {
			expect(b.body.position.y - b.radius).toBeGreaterThanOrEqual(-3)
		}
	})
})

describe('BubblePhysics.keepBubblesInside', () => {
	it('moves bubbles left under the floor or past a wall back inside', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a', 'b']))
		const [a, b] = physics.getBubbles()
		const Matter = (physics as any).Matter
		Matter.Body.setPosition(a.body, { x: 200, y: 5000 })
		Matter.Body.setPosition(b.body, { x: -300, y: 100 })

		physics.keepBubblesInside()

		const floor = (physics as any).bottomWall.bounds.min.y
		expect(a.body.position.y).toBeLessThanOrEqual(floor - a.radius)
		expect(b.body.position.x).toBeGreaterThanOrEqual(b.radius)
	})
})

describe('BubblePhysics.addBubbles capacity', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Physics never silently drops a target member"
	it('caps live bodies at MAX and reports the dropped count instead of silently truncating', async () => {
		const physics = await mkPhysics()

		const dropped = physics.addBubbles(params(ids('x', MAX_BUBBLES + 10)))

		expect(physics.bubbleCount).toBe(MAX_BUBBLES)
		expect(dropped).toBe(10)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Physics never silently drops a target member"
	it('caps a tap-origin spawn past 50 live bodies and reports it from the frame that releases it', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(ids('x', MAX_BUBBLES - 1)))

		expect(physics.spawnBubblesAt(params(['t1', 't2']), 10, 10)).toBe(1)
		expect(physics.bubbleCount).toBe(MAX_BUBBLES)

		// The same ceiling for a spawn queued by a reconcile, counted by update.
		const queued = ids('q', 2)
		physics.reconcile(params([...ids('x', MAX_BUBBLES - 1), 't1', ...queued]), {
			placements: new Map(queued.map((id) => [id, { x: 5, y: 5 }])),
		})
		expect(physics.update(16)).toBe(2)
		expect(physics.bubbleCount).toBe(MAX_BUBBLES)
	})
})

describe('BubblePhysics init guard (regression #526)', () => {
	it('addBubbles no-ops before init — never stores a bodyless bubble', () => {
		const physics = new BubblePhysics() // not initialized → Matter is null
		const dropped = physics.addBubbles(params(['a', 'b']))
		expect(physics.bubbleCount).toBe(0)
		expect(dropped).toBe(0)
	})

	it('spawnBubblesAt no-ops before init', () => {
		const physics = new BubblePhysics()
		physics.spawnBubblesAt(params(['a']), 10, 20)
		expect(physics.bubbleCount).toBe(0)
	})

	it('paints real bodies once init has run', async () => {
		const physics = new BubblePhysics()
		physics.addBubbles(params(['a', 'b'])) // pre-init: dropped
		expect(physics.bubbleCount).toBe(0)

		await physics.init(400, 600, FLOOR_Y)
		physics.addBubbles(params(['a', 'b'])) // post-init: real bodies
		expect(physics.bubbleCount).toBe(2)
		expect(physics.getBubbles().every((b) => b.body?.position)).toBe(true)
	})
})

function ghostParams(n: number): BubbleArtistParams[] {
	return Array.from({ length: n }, (_, i) => ({
		artist: { id: `__ghost__${i}`, name: '', mbid: '', isGhost: true },
		radius: 30,
	}))
}

function liveGhostCount(physics: BubblePhysics): number {
	return physics.getBubbles().filter((b) => b.artist.isGhost && !b.isFadingOut)
		.length
}

describe('ghost placeholders ignore taps', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Tap on a ghost"
	it('finds no bubble under a tap on a ghost, so nothing is followed or requested', () => {
		const g = mockBubble('__ghost__0', 100, 100, 40)
		g.artist = { id: '__ghost__0', name: '', mbid: '', isGhost: true }
		expect(findClosestBubble([g], 100, 100)).toBeUndefined()
	})

	// @spec components/infrastructure/fan/web/route/discovery "Tap on a revealed artist while other bubbles are still ghosts"
	it('finds a revealed artist under a tap even when a ghost overlaps it', () => {
		const g = mockBubble('__ghost__0', 100, 100, 40)
		g.artist = { id: '__ghost__0', name: '', mbid: '', isGhost: true }
		const a = mockBubble('A', 120, 100, 40)
		// The ghost's center is closer to the tap, but only the artist responds.
		expect(findClosestBubble([g, a], 102, 100)?.artist.id).toBe('A')
	})
})

describe('BubblePhysics.reconcile keepGhosts (progressive reveal)', () => {
	it('spawns real members in ghost slots and keeps the remaining ghosts', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(10))
		const slot = physics.getBubbles()[0]

		physics.reconcile(params(['a', 'b']), { keepGhosts: true })

		expect(physics.bubbleCount).toBe(10)
		expect(liveGhostCount(physics)).toBe(8)
		const a = physics.getBubbles().find((b) => b.artist.id === 'a')
		// The artist took a ghost body in place, with the spawn animation.
		expect(a).toBe(slot)
		expect(a?.isSpawning).toBe(true)

		// A later partial field keeps the earlier artists' bodies and fills more
		// ghost slots.
		physics.reconcile(params(['a', 'b', 'c']), { keepGhosts: true })
		expect(physics.getBubbles().find((b) => b.artist.id === 'a')).toBe(slot)
		expect(physics.bubbleCount).toBe(10)
		expect(liveGhostCount(physics)).toBe(7)
	})

	it('fades out the leftover ghosts once the field is all real', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(10))
		physics.reconcile(params(['a', 'b']), { keepGhosts: true })

		physics.reconcile(params(['a', 'b', 'c']))

		expect(liveGhostCount(physics)).toBe(0)
		physics.update(1000)
		expect(liveIds(physics)).toEqual(['a', 'b', 'c'])
		expect(physics.bubbleCount).toBe(3)
	})

	it('adds real members beyond the ghost slots as new bodies', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(2))

		physics.reconcile(params(['a', 'b', 'c']), { keepGhosts: true })

		expect(liveIds(physics)).toEqual(['a', 'b', 'c'])
		expect(liveGhostCount(physics)).toBe(0)
	})
})

const LABEL_THRESHOLD = 0.55

describe('revealed names fade in on real time', () => {
	const PHYSICS_CAP = 32

	// Elapsed real time until a ghost switched to a real artist has its name
	// drawn, with frames arriving every `frameMs` and the canvas' capped delta.
	async function msUntilNameDrawn(frameMs: number): Promise<number> {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(1))
		physics.reconcile(params(['a']))
		const bubble = physics.getBubbles().find((b) => b.artist.id === 'a')
		let elapsed = 0
		while ((bubble?.opacity ?? 0) <= LABEL_THRESHOLD && elapsed < 5000) {
			physics.update(Math.min(frameMs, PHYSICS_CAP), frameMs)
			elapsed += frameMs
		}
		return elapsed
	}

	// @spec components/infrastructure/fan/web/route/discovery "Normal frame rate"
	it('draws the name within 300 ms at 16 ms frames', async () => {
		expect(await msUntilNameDrawn(16)).toBeLessThanOrEqual(300)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Slow frames"
	it('draws the name within 300 ms at 100 ms frames, not after the capped time', async () => {
		expect(await msUntilNameDrawn(100)).toBeLessThanOrEqual(300)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
	it('reveals on the same real-time bound with reduced motion', async () => {
		// Reduced motion only changes the tap and absorption effects
		// (ArtistBubbles.applyReducedMotion); BubblePhysics takes no reduced-motion
		// input, so the reveal runs this same update at both settings.
		expect(await msUntilNameDrawn(16)).toBeLessThanOrEqual(300)
		expect(await msUntilNameDrawn(100)).toBeLessThanOrEqual(300)
	})

	it('keeps the physics step capped while the spawn uses real time', async () => {
		const physics = await mkPhysics()
		physics.spawnBubblesAt(params(['a']), 100, 100)
		const bubble = physics.getBubbles().find((b) => b.artist.id === 'a')

		physics.update(32, 100)

		expect(bubble?.spawnProgress).toBeCloseTo(0.3)
	})

	it('reveals a ghost in place: full size, fading up from the ghost opacity', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(1))
		physics.reconcile(params(['a']))
		const bubble = physics.getBubbles().find((b) => b.artist.id === 'a')

		expect(bubble?.scale).toBe(1)
		expect(bubble?.opacity).toBeCloseTo(0.35)
		let elapsed = 0
		while ((bubble?.opacity ?? 0) <= LABEL_THRESHOLD) {
			physics.update(16, 16)
			elapsed += 16
			expect(bubble?.scale).toBe(1)
		}
		// The name is drawn within a few frames of the swap.
		expect(elapsed).toBeLessThanOrEqual(64)
		physics.update(16, 200)
		expect(bubble?.isSpawning).toBe(false)
		expect(bubble?.opacity).toBe(1)
	})

	it('keeps the pop-in spawn for a bubble added from a tap', async () => {
		const physics = await mkPhysics()
		physics.spawnBubblesAt(params(['a']), 100, 100)
		const bubble = physics.getBubbles().find((b) => b.artist.id === 'a')

		expect(bubble?.scale).toBe(0)
		expect(bubble?.revealInPlace).toBeFalsy()
	})
})

describe('bubbles that come back to a full field come to rest apart', () => {
	afterEach(() => vi.restoreAllMocks())

	function worstOverlapShare(physics: BubblePhysics): number {
		const bubbles = physics.getBubbles()
		let worst = 0
		for (let i = 0; i < bubbles.length; i++) {
			for (let j = i + 1; j < bubbles.length; j++) {
				const a = bubbles[i]
				const b = bubbles[j]
				const gap = Math.hypot(
					a.body.position.x - b.body.position.x,
					a.body.position.y - b.body.position.y,
				)
				worst = Math.max(
					worst,
					(a.radius + b.radius - gap) / Math.min(a.radius, b.radius),
				)
			}
		}
		return worst
	}

	// @spec components/infrastructure/fan/web/route/discovery "Bubbles that come back to a full field come to rest apart"
	// Seeded so the spawn points repeat. Without waking the sleeping pairs that
	// overlap, 7 of these 8 seeds ended at 0.31 to 0.70 of the smaller radius.
	// Bubbles revived while still fading did not need it (0.07 to 0.20).
	it.each([1, 2, 3, 4, 5, 6, 7, 8])(
		'rests apart after bubbles pushed out come back (seed %i)',
		async (seed) => {
			vi.spyOn(Math, 'random').mockImplementation(seededRandom(seed))
			const { floorY, displayCount } = fieldLayout(412, 723, 16)
			const physics = new BubblePhysics()
			await physics.init(412, 723, floorY)
			// Each artist keeps one radius, spread over the 30 to 45 px range.
			const radius = (id: string) =>
				30 + ((Number(id.slice(1)) * 7 + (id[0] === 's' ? 3 : 0)) % 16)
			const param = (id: string) => ({ artist: artist(id), radius: radius(id) })
			physics.addBubbles(ids('t', displayCount).map(param))
			for (let i = 0; i < 1500; i++) physics.update(16)

			// A follow: the highest bubble leaves for the orb, and the answers
			// for its similar artists arrive one seed at a time.
			const top = [...physics.getBubbles()].sort(
				(a, b) => a.body.position.y - b.body.position.y,
			)[0]
			physics.removeBubble(top.artist.id)
			const shown = ids('t', displayCount).filter((id) => id !== top.artist.id)
			const newcomers = ids('s', 10).map(param)
			// Each seed's answer puts its newcomers first and pushes the oldest
			// out; the order of the next answer can bring some back.
			for (let round = 0; round < 4; round++) {
				const fresh =
					round % 2 === 0 ? newcomers.slice(0, 8) : newcomers.slice(4)
				const rest = shown.map(param)
				physics.reconcile([...fresh, ...rest].slice(0, displayCount))
				// 320 ms: the ones pushed out finish their 300 ms fade, so the next
				// answer adds them anew, at a random point inside the pile.
				for (let i = 0; i < 20; i++) physics.update(16)
				expect(physics.getBubbles().some((b) => b.isFadingOut)).toBe(false)
			}
			for (let i = 0; i < 1200; i++) physics.update(16)

			expect(worstOverlapShare(physics)).toBeLessThan(1 / 3)
		},
		// About 0.2 s each on an idle machine; the pre-push run shares a busy one.
		20_000,
	)
})

describe('bubbles at rest sleep until the field changes', () => {
	/** A bubble `top` resting on a bubble `bottom`, both settled and asleep. */
	async function stackAtRest(): Promise<{
		physics: BubblePhysics
		top: PhysicsBubble
	}> {
		const physics = await mkPhysics()
		// The floor's top edge is at y = 470 on a 400 × 600 canvas.
		physics.addBubbles([
			{ artist: artist('bottom'), radius: 40, position: { x: 200, y: 430 } },
			{ artist: artist('top'), radius: 40, position: { x: 200, y: 350 } },
		])
		for (let i = 0; i < 1500; i++) physics.update(16)
		const top = physics.getBubbles().find((b) => b.artist.id === 'top')
		if (!top) throw new Error('no top bubble')
		return { physics, top }
	}

	// @spec components/infrastructure/fan/web/route/discovery "Bubbles at rest stay where they are"
	it('keeps bubbles at rest in place, asleep, while nothing changes', async () => {
		const { physics, top } = await stackAtRest()
		expect(physics.getBubbles().every((b) => b.body.isSleeping)).toBe(true)
		const before = physics.getBubbles().map((b) => ({ ...b.body.position }))

		for (let i = 0; i < 300; i++) physics.update(16)

		expect(physics.getBubbles().map((b) => ({ ...b.body.position }))).toEqual(
			before,
		)
		expect(top.body.isSleeping).toBe(true)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Field change wakes the bubbles at rest"
	it('wakes the bubbles when one is removed, so none stays floating where it was held up', async () => {
		const { physics, top } = await stackAtRest()
		const restingY = top.body.position.y

		physics.removeBubble('bottom')
		for (let i = 0; i < 120; i++) physics.update(16)

		expect(top.body.position.y).toBeGreaterThan(restingY + 40)
	})

	it('wakes the bubbles when one is added', async () => {
		const { physics } = await stackAtRest()

		physics.addBubbles(params(['new']))

		expect(physics.getBubbles().some((b) => b.body.isSleeping)).toBe(false)
	})

	it('wakes the bubbles when the walls are rebuilt on resize', async () => {
		const { physics } = await stackAtRest()

		await physics.init(400, 500, 370)

		expect(physics.getBubbles().some((b) => b.body.isSleeping)).toBe(false)
	})
})

describe('a tap top-up enters a few bubbles per frame', () => {
	it('lets a 30-artist top-up leave the tap point over 10 updates', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a']))
		const added = ids('n', 30)
		physics.reconcile(params(['a', ...added]), {
			placements: new Map(added.map((id) => [id, { x: 200, y: 200 }])),
		})

		const entered: number[] = []
		for (let i = 0; i < 10; i++) {
			entered.push(physics.bubbleCount - 1)
			physics.update(16)
		}

		expect(SPAWNS_PER_FRAME).toBe(3)
		expect(entered).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27])
		expect(physics.bubbleCount - 1).toBe(30)
		expect(physics.pendingSpawnParams()).toEqual([])
	})

	it('drops a queued spawn that leaves the target before it enters', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a']))
		physics.reconcile(params(['a', 'b', 'c']), {
			placements: new Map([
				['b', { x: 200, y: 200 }],
				['c', { x: 200, y: 200 }],
			]),
		})

		physics.reconcile(params(['a', 'c']))
		physics.update(16)

		expect(liveIds(physics)).toEqual(['a', 'c'])
	})
})

describe('similar artists replace the shown bubbles they push out', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Similar artist bubble spawning"
	it('starts fading the pushed-out bubbles in the same reconcile that queues the new spawns', async () => {
		const physics = await mkPhysics()
		const old = ids('o', 30)
		physics.addBubbles(params(old))
		const added = ids('n', 10)

		// The field owner puts the 10 similar artists first; the last 10 of
		// the shown 30 are pushed past the display count.
		physics.reconcile(params([...added, ...old.slice(0, 20)]), {
			placements: new Map(added.map((id) => [id, { x: 120, y: 300 }])),
		})

		// No frame has run: the fade and the spawn queue start together.
		const fading = physics
			.getBubbles()
			.filter((b) => b.isFadingOut)
			.map((b) => b.artist.id)
			.sort()
		expect(fading).toEqual(old.slice(20).sort())
		expect(physics.pendingSpawnParams().map((p) => p.artist.id)).toEqual(added)

		// The first spawns leave the tap point on the next frame, while the
		// pushed-out bubbles are still fading.
		physics.update(16)
		const byId = new Map(physics.getBubbles().map((b) => [b.artist.id, b]))
		expect(byId.get('n0')?.isSpawning).toBe(true)
		expect(byId.get('o29')?.isFadingOut).toBe(true)
		expect(byId.get('o29')?.fadeOutProgress).toBeLessThan(1)
	})
})

describe('fading bubbles stop colliding', () => {
	it('stops a fading body from pushing the others and restores it when revived', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a', 'b']))
		const a = physics.getBubbles().find((b) => b.artist.id === 'a')

		physics.reconcile(params(['b']))
		expect(a?.isFadingOut).toBe(true)
		expect(a?.body.collisionFilter.mask).toBe(0)

		physics.reconcile(params(['a', 'b']))
		expect(a?.isFadingOut).toBe(false)
		expect(a?.body.collisionFilter.mask).toBe(0xffffffff)
	})

	it('lets a bubble resting on a fading one fall through it', async () => {
		const physics = await mkPhysics()
		physics.addBubbles([
			{ artist: artist('bottom'), radius: 40, position: { x: 200, y: 430 } },
			{ artist: artist('top'), radius: 40, position: { x: 200, y: 350 } },
		])
		for (let i = 0; i < 1500; i++) physics.update(16)
		const top = physics.getBubbles().find((b) => b.artist.id === 'top')
		const restingY = top?.body.position.y ?? 0

		physics.fadeOutBubble('bottom')
		for (let i = 0; i < 10; i++) physics.update(16)

		expect(top?.body.position.y).toBeGreaterThan(restingY)
	})
})

describe('the first bubble field bleeds in', () => {
	const STEP = 16

	/** Runs `ms` of real time in `STEP` ms frames. */
	function run(physics: BubblePhysics, ms: number): void {
		for (let t = 0; t < ms; t += STEP) physics.update(STEP, STEP)
	}

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('holds every bubble back, unseen, then starts each within 650 ms of the first', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(ids('b', 30)), { entrance: true })
		const bubbles = physics.getBubbles()
		expect(bubbles.every((b) => b.opacity === 0 || b.entrance)).toBe(true)

		const startedAt = new Map<string, number>()
		for (let t = 0; t <= 800; t += STEP) {
			for (const b of bubbles) {
				if (b.opacity > 0 && !startedAt.has(b.artist.id)) {
					startedAt.set(b.artist.id, t)
				}
			}
			physics.update(STEP, STEP)
		}
		expect(startedAt.size).toBe(30)
		const starts = [...startedAt.values()]
		// The body starts a glow lead after the bubble's turn.
		expect(Math.max(...starts) - Math.min(...starts)).toBeLessThanOrEqual(
			650 + STEP,
		)
		expect(new Set(starts).size).toBeGreaterThan(5)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('ends with every bubble in place and fully shown', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(ids('b', 30)), { entrance: true })
		run(physics, 2200)
		for (const b of physics.getBubbles()) {
			expect([b.entrance, b.opacity, b.scale]).toEqual([undefined, 1, 1])
		}
	})

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('follows real time: slow frames take as long as fast ones', async () => {
		const fast = await mkPhysics()
		const slow = await mkPhysics()
		fast.addBubbles(params(['a']), { entrance: true })
		slow.addBubbles(params(['a']), { entrance: true })
		for (let t = 0; t < 600; t += 10) fast.update(10, 10)
		for (let t = 0; t < 600; t += 100) slow.update(32, 100)
		const a = fast.getBubbles()[0]
		const b = slow.getBubbles()[0]
		expect(b.opacity).toBeCloseTo(a.opacity, 5)
		expect(b.scale).toBeCloseTo(a.scale, 5)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Re-entry"
	it('shows cached bubbles in place with no entrance', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(ids('b', 10)))
		for (const b of physics.getBubbles()) {
			expect([b.entrance, b.opacity, b.scale]).toEqual([undefined, 1, 1])
		}
	})

	// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
	it('only fades each bubble in under reduced motion, within 100 ms, none waiting', async () => {
		const physics = await mkPhysics()
		physics.reducedMotion = true
		physics.addBubbles(params(ids('b', 10)), { entrance: true })
		const frames = physics.getBubbles().map((b) => b.entrance?.frame)
		expect(frames.every((f) => f === undefined || f.glow === 0)).toBe(true)
		run(physics, 112)
		for (const b of physics.getBubbles()) {
			expect([b.entrance, b.opacity, b.scale]).toEqual([undefined, 1, 1])
		}
	})

	it('keeps a ghost still bleeding in on its schedule when its artist arrives', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(ghostParams(3), { entrance: true })
		const before = physics.getBubbles().map((b) => b.entrance?.clock)
		physics.reconcile(params(['a', 'b', 'c']))
		const revealed = physics.getBubbles().filter((b) => !b.artist.isGhost)
		expect(revealed).toHaveLength(3)
		expect(revealed.map((b) => b.entrance?.clock)).toEqual(before)
		expect(revealed.every((b) => b.revealInPlace !== true)).toBe(true)
	})

	it('fades a bubble out from what is shown when it leaves while entering', async () => {
		const physics = await mkPhysics()
		physics.addBubbles(params(['a']), { entrance: true })
		run(physics, 500)
		const a = physics.getBubbles()[0]
		const shown = a.opacity
		expect(shown).toBeGreaterThan(0)
		physics.fadeOutBubble('a')
		expect(a.entrance).toBeUndefined()
		expect(a.fadeOutProgress).toBeCloseTo(1 - shown)
	})
})
