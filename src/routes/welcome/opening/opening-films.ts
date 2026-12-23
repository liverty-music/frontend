import type { OpeningFilm } from './opening-film'
import {
	clamp01,
	easeInOut,
	fall,
	keyframes,
	mix,
	overshoot,
	progress,
	pulse,
	settle,
	tremble,
} from './opening-motion'
import type { Fill, Letter, Stage } from './opening-stage'

/**
 * The six opening films as pure functions of time: `openingFrame` says where
 * every letter stands and which values the shaders get at `t` seconds. The same
 * `t` always gives the same picture. The films were tuned by eye with the owner
 * (`prototype/index.html` of the OpenSpec change
 * `reveal-service-name-on-welcome`), so their numbers have no other source.
 */

type Vec2 = readonly [number, number]
type Vec3 = readonly [number, number, number]
type Vec4 = readonly [number, number, number, number]

/** The word a letter belongs to; the shaders colour each word on its own. */
export const Word = { live: 0, liberty: 1, music: 2, times: 3 } as const
type Word = (typeof Word)[keyof typeof Word]

/** What a film can do to a letter besides placing it. */
interface LetterEffects {
	readonly stretchX?: number
	readonly stretchY?: number
	/** The letter it turns into, and how far it has turned (0 to 1). */
	readonly turnsInto?: string
	readonly turned?: number
	/** Thinner by this many CSS pixels. */
	readonly erode?: number
	/** The share of its lines that are missing. */
	readonly dropLines?: number
	/** Only one side of a line is left: its normal and its distance, in em. */
	readonly cut?: Vec3
	/** Only the part between these two heights shows. */
	readonly clip?: Vec2
}

export interface PlacedLetter extends Letter, LetterEffects {
	/** Clockwise, in radians. */
	readonly rotation: number
	readonly word: Word
}

/**
 * The way the bleed runs: the centre, the kind and a value. `line` runs at the
 * angle `value`; `circle` follows the circle round the centre, clockwise for 1
 * and counterclockwise for -1; `rays` leave the centre for 1 and enter it for -1.
 */
export interface BleedField {
	readonly x: number
	readonly y: number
	readonly kind: 'line' | 'circle' | 'rays'
	readonly value: number
}

export interface OpeningFrame {
	readonly time: number
	readonly letters: readonly PlacedLetter[]
	/** The strength of the bleed, 0 to 1. */
	readonly bleed: number
	readonly bleedField: BleedField
	/** Whether pieces of the letters drop out while the film bleeds. */
	readonly dropsPieces: boolean
	/** 1 once LIBERTY takes the colour of LIVE. */
	readonly fuse: number
	/** When the words meet, and how far past that moment the film is. */
	readonly hitTime: number
	readonly hit: number
	readonly lamp: number
	/** Values of the film's own shader. */
	readonly values: Vec4
	readonly light: Vec2
	readonly bloom: number
}

/** A tap on the finished name. */
export interface Tap {
	/** The film's time when it came. */
	readonly time: number
	readonly x: number
	readonly y: number
}

/**
 * The tap that counts after another one at `time`: the new one on a finished
 * name, or the last one while that is less than `TAP_PAUSE` ago.
 */
export function countTap(
	film: OpeningFilm,
	last: Tap | null,
	next: Tap,
): Tap | null {
	const tooSoon = last !== null && next.time - last.time < TAP_PAUSE
	return next.time < filmEnd(film) || tooSoon ? last : next
}

export interface FrameOptions {
	/** The finished name as a still picture, for reduced motion. */
	readonly still?: boolean
	/** How far the visitor has scrolled to Screen 1, 0 to 1. */
	readonly scrolled?: number
	readonly tap?: Tap | null
}

/** The camera: how close, how tilted, and the point it looks at. */
interface Camera {
	readonly zoom: number
	readonly tilt: number
	readonly x: number
	readonly y: number
}

type Place = (
	glyph: string,
	x: number,
	y: number,
	size: number,
	rotation: number,
	word: Word,
	effects?: LetterEffects,
) => void

/** Where a point of the stage appears through the camera. */
type See = (x: number, y: number) => Vec2

interface Shot {
	readonly stage: Stage
	readonly see: See
	readonly camera: Camera
}

interface Film {
	readonly fill: Fill
	/** When the words meet, and when the name is complete. */
	readonly hit: number
	readonly end: number
	/** The bleeds while the name comes together. */
	readonly bleeds: readonly (readonly [
		time: number,
		strength: number,
		width: number,
	])[]
	readonly dropsPieces?: true
	readonly bloom: number
	camera?(t: number, stage: Stage): Camera
	/** Places the letters and returns `fuse`. */
	letters(t: number, shot: Shot, place: Place): number
	values?(t: number, shot: Shot): Vec4
	light?(t: number, shot: Shot): Vec2
	bleedField(t: number, shot: Shot): BleedField
}

/** The time whose picture stands for a film under reduced motion. */
const STILL_TIME = 9
/** How long after `end` the letters stand in their places for good. */
const SETTLED = 0.6
/** At rest the bleed comes back this often, in three pulses. */
export const REST_PERIOD = 3.6
const REST_STARTS = 1
/** How long the burst of a tap lasts. */
const TAP_SECONDS = 0.5
/**
 * The soonest another tap counts, in seconds. A name tapped every 0.6 s
 * flashed over 35% of the picture in Signal, more than WCAG 2.3.1 allows; every
 * second it is 10%.
 */
const TAP_PAUSE = 1

const QUARTER = Math.PI / 2

/** The time since the slow movement last began, or null before it begins. */
const restTime = (end: number, t: number): number | null =>
	t > end + REST_STARTS ? (t - end - REST_STARTS) % REST_PERIOD : null

/** The bleed at rest gives each of its three pulses a direction of its own. */
const restField = (
	end: number,
	t: number,
	pulses: readonly [BleedField, BleedField, BleedField],
): BleedField | null => {
	const k = restTime(end, t)
	return k === null ? null : pulses[k < 0.86 ? 0 : k < 1.17 ? 1 : 2]
}

const line = (value: number): BleedField => ({
	x: 0,
	y: 0,
	kind: 'line',
	value,
})
const DOWN = line(QUARTER)
const UP = line(-QUARTER)
const SIDEWAYS = line(0)

/* ---------- Horizon ---------- */

/** The height of the floor the words stand on; it rises at the start. */
const horizonFloor = (t: number, s: Stage): number =>
	s.bottom +
	s.livertyHeight * 0.05 +
	(1 - settle(progress(t, 0, 0.7))) * s.height * 0.3
/** The camera skims the grooves, then rises while the light waits behind the edge. */
const horizonRise = (t: number, s: Stage): number =>
	s.height *
	(mix(0.085, 0.27, easeInOut(progress(t, 0.15, 1.75))) +
		0.012 * Math.sin(Math.max(0, t - 3) * 0.5))
const horizonRadius = (s: Stage): number =>
	s.portrait ? s.height * 0.44 : Math.min(s.width * 0.46, s.height)

/** The words stand on the turning record and come round to the front. */
const horizon: Film = {
	fill: {
		landscape: [0.82, 0.58],
		portrait: [0.92, 0.48],
		firstWords: 0.3,
		stretch: [1.2, 2],
	},
	hit: 1.8,
	end: 2.85,
	bleeds: [
		[0.42, 0.35, 0.16],
		[1.12, 0.35, 0.16],
		[1.8, 1, 0.26],
		[2.22, 0.55, 0.18],
	],
	bloom: 0.42,
	camera: (t, s) => ({
		zoom:
			1 +
			0.42 * (1 - settle(progress(t, 0, 1))) +
			0.05 *
				easeInOut(progress(t, 1.15, 0.62)) *
				(t < 1.8 ? 1 : Math.exp(-(t - 1.8) * 7)),
		tilt: 0,
		x: s.width / 2,
		y: s.bottom,
	}),
	values: (t, { stage: s, see, camera }) => [
		see(s.width / 2, horizonFloor(t, s))[1],
		t * 0.9 - 5 * (1 - settle(progress(t, 0, 1.7))),
		horizonRadius(s) * camera.zoom,
		horizonRise(t, s) * camera.zoom,
	],
	light: (t, { stage: s, see }) => {
		const radius = horizonRadius(s)
		const rim =
			horizonFloor(t, s) -
			(horizonRise(t, s) * radius) / (s.height * 1.1 + radius)
		const between =
			s.top +
			s.livertyHeight +
			(s.bottom - s.top - s.livertyHeight - s.musicHeight) / 2
		return [
			see(s.width / 2, mix(rim, between, easeInOut(progress(t, 1.84, 0.9))))[1],
			t < 1.8
				? 0.1 + 0.22 * progress(t, 0, 1.8)
				: 1 + 0.45 * Math.exp(-(t - 1.8) * 3.5) + 0.07 * Math.sin(t * 2.1),
		]
	},
	letters(t, { stage: s, see }, place) {
		const floor = horizonFloor(t, s)
		const rise = horizonRise(t, s)
		const edge = floor - rise
		const radius = s.portrait ? s.width * 0.62 : s.width * 0.42
		const heightOf = (l: Letter): number => s.capHeight * s.stretch * l.size
		/** A letter at the angle `phi` of the record's edge. */
		const ride = (
			l: Letter,
			phi: number,
			word: Word,
			glyph = l.glyph,
		): void => {
			const angle = phi + (l.x - s.width / 2) / radius
			const away = clamp01(Math.abs(phi) * 1.6)
			if (Math.abs(angle) > 2.9) return
			const scale = 1 / (1 + (1 - Math.cos(angle)) * 0.62 * away)
			place(
				glyph,
				mix(l.x, s.width / 2 + radius * Math.sin(angle) * scale, away),
				edge + rise * scale - (heightOf(l) * scale) / 2,
				l.size * scale,
				0,
				word,
				{
					stretchX: Math.max(0.12, mix(1, Math.abs(Math.cos(angle)), away)),
				},
			)
		}
		const live = keyframes(t, [
			[0, -3.6],
			[0.46, 0],
			[0.66, 0.05],
			[1.12, 3.7],
		])
		const liberty = keyframes(t, [
			[0.58, -4.2],
			[1.1, 0],
			[1.2, 0],
		])
		const v = keyframes(t, [
			[1.12, -3.3],
			[1.8, 0],
		])
		const up = easeInOut(progress(t, 1.88, 0.44))
		const met = t >= 1.8
		if (t < 1.12) for (const l of s.live) ride(l, live, Word.live)
		if (t > 0.58) {
			s.liberty.forEach((l, i) => {
				if (!met) {
					ride(l, liberty, Word.liberty)
					return
				}
				const to = s.liverty[i]
				if (i === 2) {
					// The B is thrown off when the V arrives.
					const q = progress(t, 1.8, 0.45)
					if (q < 1) {
						place(
							'B',
							l.x + q * s.width * 0.5,
							floor -
								heightOf(l) / 2 -
								(q * 4.2 - q * q * 1.2) *
									Math.max(s.livertySize, s.height * 0.34),
							l.size * (1 - q * 0.3),
							q * 3,
							Word.liberty,
						)
					}
				}
				const shake =
					i === 2
						? 0
						: (i < 2 ? -1 : 1) * tremble(t, 1.8, 20, 8) * s.livertySize * 0.2
				place(
					i === 2 ? 'V' : l.glyph,
					mix(l.x + shake, to.x, up),
					mix(floor - heightOf(l) / 2, to.y, up),
					mix(l.size, to.size, up),
					0,
					i === 2 ? Word.live : Word.liberty,
				)
			})
		}
		if (!met && t > 1.12) ride(s.liberty[2], v, Word.live, 'V')
		s.music.forEach((l, i) => {
			// Never ahead of the word above.
			const e = Math.min(
				up,
				settle(progress(t, 1.98 + Math.abs(i - 2) * 0.05, 0.5)),
			)
			if (e > 0) {
				place(
					l.glyph,
					l.x,
					l.y + (1 - e) * (s.musicHeight * 1.1),
					l.size,
					0,
					Word.music,
					{ clip: [-9999, see(s.width / 2, floor)[1]] },
				)
			}
		})
		return progress(t, 1.8, 0.1)
	},
	/** Along the record's edge; vertical while MUSIC rises. */
	bleedField(t, { stage: s }) {
		const edge = (value: number): BleedField => ({
			x: s.width / 2,
			y: s.bottom - s.width * 0.75,
			kind: 'circle',
			value,
		})
		return (
			restField(this.end, t, [edge(-1), UP, edge(1)]) ??
			(t < 2.03 ? edge(-1) : UP)
		)
	},
}

/* ---------- Scratch ---------- */

const TURN = 6.2832

/** How far the record is turned: spun in, dragged back, thrown forward. */
const scratchAngle = (t: number): number =>
	t < 0.46
		? -3.6 * (1 - progress(t, 0, 0.46)) ** 2.2
		: keyframes(t, [
				[0.62, 0],
				[0.78, -0.62],
				[1.14, TURN],
				[1.36, TURN],
				[1.5, 5.98],
				[1.64, 6.42],
				[1.78, TURN],
			]) - (t >= 1.14 ? TURN : 0)

/** The words lie on a record that is scratched; every stop leaves another word. */
const scratch: Film = {
	fill: {
		landscape: [0.9, 0.72],
		portrait: [0.93, 0.54],
		firstWords: 0.34,
		stretch: [1.3, 2.05],
	},
	hit: 1.78,
	end: 2.7,
	bleeds: [
		[0.4, 0.35, 0.14],
		[0.72, 0.7, 0.16],
		[1.08, 0.35, 0.14],
		[1.46, 0.45, 0.14],
		[1.78, 0.85, 0.24],
		[2.42, 0.4, 0.18],
	],
	bloom: 0.4,
	values(t, { stage: s }) {
		const speed =
			t < 1.14 || t > 1.16 ? scratchAngle(t) - scratchAngle(t - 0.016) : 0
		const k = restTime(this.end, t) ?? 0
		const nudge = 0.3 * pulse(k, 0.6, 0.34) - 0.22 * pulse(k, 1.05, 0.24)
		return [
			scratchAngle(t),
			t > 1.8 ? 0 : -speed * 1.5,
			s.portrait ? s.width * 0.6 : Math.min(s.width * 0.41, s.height * 0.8),
			scratchAngle(t) + Math.max(0, t - 1.78) * 0.9 + nudge,
		]
	},
	letters(t, { stage: s }, place) {
		const up = easeInOut(progress(t, 1.86, 0.3))
		if (t < 0.93) {
			for (const l of s.live) {
				place(l.glyph, l.x, s.centreY, l.size, 0, Word.live)
			}
		} else {
			const v = t >= 1.5
			s.liberty.forEach((l, i) => {
				const to = s.liverty[i]
				place(
					i === 2 ? (v ? 'V' : 'B') : l.glyph,
					mix(l.x, to.x, up),
					mix(s.centreY, to.y, up),
					mix(l.size, to.size, up) * (1 + tremble(t, 1.78, 24, 9) * 0.05),
					0,
					i === 2 && v ? Word.live : Word.liberty,
				)
			})
		}
		s.music.forEach((l, i) => {
			const e = progress(t, 1.96 + i * 0.07, 0.42)
			if (e <= 0) return
			const angle = (1 - settle(e)) * -1.7
			const dx = l.x - s.width / 2
			const dy = l.y - s.centreY
			const c = Math.cos(angle)
			const n = Math.sin(angle)
			place(
				l.glyph,
				s.width / 2 + dx * c - dy * n,
				s.centreY + dx * n + dy * c,
				l.size,
				angle,
				Word.music,
			)
		})
		return progress(t, 1.78, 0.1)
	},
	/** Around the record, reversing with the scratch. */
	bleedField(t, { stage: s }) {
		const speed = scratchAngle(t + 0.012) - scratchAngle(t - 0.03)
		const around = (value: number): BleedField => ({
			x: s.width / 2,
			y: s.centreY,
			kind: 'circle',
			value,
		})
		const turning = t < 1.78 && Math.abs(speed) > 0.002 && Math.abs(speed) < 3
		return (
			restField(this.end, t, [around(1), around(-1), around(1)]) ??
			around(turning ? Math.sign(speed) : 1)
		)
	},
}

/* ---------- Beam ---------- */

/** Two lamps turn over a record until they meet. */
const beam: Film = {
	fill: {
		landscape: [0.9, 0.72],
		portrait: [0.93, 0.54],
		firstWords: 0.34,
		stretch: [1.3, 2.05],
	},
	hit: 1.8,
	end: 2.75,
	bleeds: [
		[0.4, 0.35, 0.14],
		[1.04, 0.35, 0.14],
		[1.8, 1, 0.26],
		[2.6, 0.35, 0.2],
	],
	bloom: 0.4,
	/** The angles of the two lamps, and the angle up to which MUSIC is lit. */
	values(t) {
		const h = QUARTER
		if (t < 1.8) {
			return [
				keyframes(t, [
					[0, h * 1.4],
					[0.44, 0],
					[0.62, -0.06],
					[1.04, -h],
					[1.24, -h],
					[1.8, -2 * h],
				]),
				keyframes(t, [
					[0, -h * 0.55],
					[0.44, -h],
					[0.62, -h],
					[1.04, 0],
					[1.24, 0.06],
					[1.8, 2 * h],
				]),
				4,
				0,
			]
		}
		const sweep = easeInOut(progress(t, 1.94, 0.62))
		const drift = easeInOut(progress(t, 2.5, 1.2))
		const angle = 2 * h * (1 - sweep)
		return [
			angle + drift * (0.42 + 0.16 * Math.sin(t * 0.5)),
			angle - drift * (0.42 + 0.16 * Math.sin(t * 0.43 + 1)),
			t > 2.56 ? -4 : mix(3.3, -3.4, t < 1.94 ? 0 : sweep * 0.53),
			0,
		]
	},
	letters(t, { stage: s }, place) {
		const m = easeInOut(progress(t, 1.22, 0.56))
		if (t < 1.8) {
			s.live.forEach((l, i) => {
				const to = s.liverty[i]
				place(
					l.glyph,
					i === 2
						? mix(l.x, to.x, m)
						: mix(s.width / 2 + (l.x - s.width / 2) * 1.15, to.x, m),
					mix(s.centreY, to.y, m),
					mix(l.size * 1.15, s.livertySize, m),
					0,
					Word.live,
				)
			})
			s.liberty.forEach((l, i) => {
				const to = s.liverty[i]
				place(
					l.glyph,
					mix(l.x, to.x, m),
					mix(s.centreY, to.y, m),
					mix(l.size, to.size, m),
					0,
					Word.liberty,
					i === 2
						? { turnsInto: 'V', turned: easeInOut(progress(t, 1.4, 0.36)) }
						: undefined,
				)
			})
		} else {
			for (const l of s.liverty) {
				place(
					l.glyph,
					l.x,
					l.y,
					l.size * (1 + tremble(t, 1.8, 24, 9) * 0.04),
					0,
					Word.live,
				)
			}
			for (const l of s.music) place(l.glyph, l.x, l.y, l.size, 0, Word.music)
		}
		return progress(t, 1.8, 0.1)
	},
	/** Around the record, following the light. */
	bleedField(t, { stage: s }) {
		const around = (value: number): BleedField => ({
			x: s.width / 2,
			y: s.centreY,
			kind: 'circle',
			value,
		})
		return (
			restField(this.end, t, [around(1), around(-1), around(1)]) ??
			around(t < 0.72 ? -1 : t < 1.94 ? 1 : -1)
		)
	},
}

/* ---------- Signal ---------- */

/** LIVE, × and LIBERTY arrive one above the other, each on its own beat. */
const arrivals = (t: number) => ({
	live: settle(progress(t, 0.05, 0.45)),
	liberty: settle(progress(t, 0.42, 0.45)),
	times: overshoot(progress(t, 0.28, 0.3)),
})

/** Two channels jam into one line until the V comes through. */
const signal: Film = {
	fill: {
		landscape: [0.965, 0.86],
		portrait: [0.95, 0.8],
		firstWords: 0.33,
		stretch: [1.5, 2.9],
		centredIn: 0.93,
	},
	hit: 1.92,
	end: 2.7,
	bleeds: [
		[0.12, 0.6, 0.16],
		[0.5, 0.6, 0.16],
		[1.2, 0.35, 0.16],
		[1.62, 0.3, 0.3],
		[1.92, 1, 0.2],
		[2.42, 0.45, 0.2],
	],
	dropsPieces: true,
	bloom: 0.42,
	camera(t, s) {
		// Two close-ups that cut in with the words.
		const closeUps = [
			{ from: 0, to: 0.13, zoom: 3.2, on: s.live[1], tilt: 0.05 },
			{ from: 0.42, to: 0.54, zoom: 2.6, on: s.liberty[5], tilt: -0.06 },
		]
		const cut = closeUps.find((c) => t >= c.from && t < c.to)
		if (cut) {
			return {
				zoom: cut.zoom * (1 + (t - cut.from) * 0.9),
				tilt: cut.tilt,
				x: cut.on.x,
				y: cut.on.y,
			}
		}
		const k =
			easeInOut(progress(t, 1, 0.42)) *
			(t < 1.92 ? 1 : Math.exp(-(t - 1.92) * 20))
		return {
			zoom: 1 + 1.35 * k,
			tilt: 0.05 * k,
			x: s.liverty[2].x,
			y: s.liverty[2].y,
		}
	},
	letters(t, { stage: s }, place) {
		const arrived = arrivals(t)
		const m = progress(t, 1, 0.3)
		const k = fall(m)
		const jam = progress(t, 1.3, 0.62)
		const jamming = jam > 0 && jam < 1
		const shiver = (n: number): number =>
			jamming
				? Math.sin(t * (20 + n * 1.5) + n) * 8 * s.livertySize * 0.0014
				: 0
		const lift = (1 - k) * (m * (1 - m) * 4) * s.livertySize * 0.08
		s.liberty.forEach((l, i) => {
			if (i === 2 && jam >= 1) return
			const to = s.liverty[i]
			place(
				l.glyph,
				mix(l.x, to.x, k),
				mix(l.y, to.y, k) + lift + shiver(i),
				mix(l.size, to.size, k),
				0,
				Word.liberty,
				{ dropLines: Math.max(1 - arrived.liberty, i === 2 ? jam * 1.02 : 0) },
			)
		})
		s.live.forEach((l, i) => {
			const to = s.liverty[i]
			place(
				l.glyph,
				mix(l.x, to.x, k),
				mix(l.y, to.y, k) + shiver(i + 9),
				mix(l.size, to.size, k),
				0,
				Word.live,
				{
					dropLines: Math.max(
						1 - arrived.live,
						i === 2 && m >= 1 ? 0.45 * (1 - jam) : 0,
					),
				},
			)
		})
		if (m < 1) {
			place(
				s.times.glyph,
				s.times.x,
				s.times.y,
				s.times.size * arrived.times,
				0,
				Word.times,
				{ stretchY: Math.max(0.05, 1 - k), dropLines: k },
			)
		}
		const g = progress(t, 2.02, 0.55)
		if (g > 0) {
			s.music.forEach((l, i) =>
				place(
					l.glyph,
					l.x + (1 - settle(g)) * s.width * 0.25 * (i % 2 ? 1 : -1),
					l.y,
					l.size,
					0,
					Word.music,
					{ dropLines: 1 - clamp01(g * 1.5) },
				),
			)
		}
		return progress(t, 1.85, 0.12)
	},
	bleedField: () => SIDEWAYS,
}

/* ---------- Cross ---------- */

/** LIVE drops, LIBERTY crosses it on the I they share, and the column swings down. */
const cross: Film = {
	fill: {
		landscape: [0.88, 0.74],
		portrait: [0.93, 0.56],
		firstWords: 0.26,
		stretch: [1.3, 2.05],
	},
	hit: 1.66,
	end: 2.5,
	bleeds: [
		[0.16, 0.5, 0.16],
		[0.5, 0.5, 0.14],
		[1.66, 1, 0.26],
		[2.14, 0.6, 0.2],
	],
	bloom: 0.5,
	camera(t, s) {
		const a = 1 - settle(progress(t, 0.02, 0.62))
		return {
			zoom:
				1 +
				a * 3.4 +
				0.12 *
					easeInOut(progress(t, 1, 0.6)) *
					(t < 1.66 ? 1 : Math.exp(-(t - 1.66) * 8)),
			tilt: a * -0.22,
			x: s.liverty[1].x + s.width * 0.06,
			y: s.height * 0.32,
		}
	},
	letters(t, { stage: s }, place) {
		const shared = s.liverty[1]
		if (t < 1.66) {
			const k = easeInOut(progress(t, 1.08, 0.58))
			const size = Math.min(
				s.livertySize * 0.86,
				(s.height * 0.75) / 4.35 / (s.capHeight * s.stretch),
			)
			const step = s.capHeight * size * s.stretch * 1.13
			const row = s.liberty
			const middle = (row[0].x + row[6].x) / 2
			const x = mix(
				s.width / 2 - ((middle - row[1].x) / row[1].size) * size,
				shared.x,
				k,
			)
			const y = mix(s.height * 0.43 - step * 0.5, shared.y, k)
			const now = mix(size, s.livertySize, k)
			row.forEach((l, i) => {
				if (i === 1) return
				const e = settle(progress(t, 0.38 + Math.abs(i - 1) * 0.045, 0.42))
				const offset = mix(
					((l.x - row[1].x) / l.size) * size,
					s.liverty[i].x - shared.x,
					k,
				)
				place(
					l.glyph,
					x + offset + (1 - e) * (i < 1 ? -1 : 1) * s.width * 0.6,
					y,
					now,
					0,
					Word.liberty,
					{ erode: (1 - e) * now * 0.1 },
				)
			})
			s.live.forEach((l, i) => {
				const e = settle(progress(t, 0.04 + i * 0.06, 0.45))
				const d = i - 1
				if (d === 0) {
					place('I', x, y - (1 - e) * s.height * 0.22, now, 0, Word.live)
					return
				}
				const swing =
					i === 2
						? fall(progress(t, 1.14, 0.52))
						: easeInOut(progress(t, 1.08 + i * 0.02, 0.5))
				const radius =
					mix(Math.abs(d) * step, Math.abs(s.liverty[i].x - shared.x), swing) +
					Math.sin(Math.PI * swing) * step * 0.35
				const angle =
					d < 0 ? mix(-QUARTER, -Math.PI, swing) : mix(QUARTER, 0, swing)
				place(
					l.glyph,
					x + Math.cos(angle) * radius,
					y + Math.sin(angle) * radius - (1 - e) * s.height * 0.8,
					now,
					Math.sin(Math.PI * swing) * (d < 0 ? 0.5 : -0.7),
					Word.live,
				)
			})
		} else {
			const shake = tremble(t, 1.66) * 0.05
			const v = s.liverty[2]
			for (const l of s.liverty) {
				place(
					l.glyph,
					l.x + (l.x - v.x) * shake,
					l.y,
					l.size * (1 + shake * 0.6),
					0,
					Word.live,
				)
			}
			// The V splits the B.
			const b = progress(t, 1.66, 0.32)
			if (b < 1) {
				for (const side of [-1, 1]) {
					place(
						'B',
						v.x + side * b * s.livertySize * 0.9,
						v.y - b * s.livertySize * 0.5 + b * b * s.livertySize * 1.6,
						s.livertySize,
						side * b * 1.3,
						Word.liberty,
						{ cut: [-side, 0, 0], erode: b * s.livertySize * 0.12 },
					)
				}
			}
		}
		const g = progress(t, 1.9, 0.5)
		if (g > 0) {
			// MUSIC swings in on a hinge at the left end of LIVERTY.
			const angle = (1 - overshoot(g)) * (s.portrait ? 1.25 : 0.75)
			const hingeY = s.top + s.livertyHeight
			const c = Math.cos(angle)
			const n = Math.sin(angle)
			for (const l of s.music) {
				const dx = l.x - s.left
				const dy = l.y - hingeY
				place(
					l.glyph,
					s.left + dx * c - dy * n,
					hingeY + dx * n + dy * c,
					l.size,
					angle,
					Word.music,
					{ erode: (1 - clamp01(g * 3)) * l.size * 0.12 },
				)
			}
		}
		return progress(t, 1.5, 0.2)
	},
	/** Vertical, then horizontal, then along the swing. */
	bleedField(t, { stage: s, see }) {
		const [x, y] = see(s.liverty[1].x, s.liverty[1].y)
		const column: BleedField = { x, y, kind: 'circle', value: -1 }
		const music: BleedField = {
			x: s.left,
			y: s.top + s.livertyHeight,
			kind: 'circle',
			value: -1,
		}
		return (
			restField(this.end, t, [DOWN, SIDEWAYS, column]) ??
			(t < 0.34 ? DOWN : t < 1 ? SIDEWAYS : t < 1.93 ? column : music)
		)
	},
}

/* ---------- Warp ---------- */

/** The letters fly in from the depth, the V from behind the viewer. */
const warp: Film = {
	fill: {
		landscape: [0.92, 0.78],
		portrait: [0.94, 0.62],
		firstWords: 0.3,
		stretch: [1.3, 2.3],
	},
	hit: 1.74,
	end: 2.6,
	bleeds: [
		[0.36, 0.4, 0.14],
		[0.98, 0.4, 0.14],
		[1.74, 1, 0.26],
		[2.36, 0.45, 0.2],
	],
	bloom: 0.5,
	values(t) {
		const speed = t < 1.74 ? 0.9 : 0.9 * Math.exp(-(t - 1.74) * 2.6)
		return [
			t * 0.28 + (1 - Math.exp(-Math.min(t, 1.74) * 1.1)) * 1.6,
			0.18 + speed * 0.8,
			speed,
			0,
		]
	},
	letters(t, { stage: s }, place) {
		const cx = s.width / 2
		const cy = s.centreY
		/** A letter `z` times as near as the finished name. */
		const at = (
			l: Letter,
			z: number,
			glyph: string,
			word: Word,
			rotation = 0,
		): void => {
			if (z < 0.02 || z > 14) return
			place(
				glyph,
				cx + (l.x - cx) * z,
				cy + (l.y - cy) * z,
				l.size * z,
				rotation,
				word,
			)
		}
		/** Comes out of the depth, waits, and passes the viewer. */
		const passing = (start: number, there: number, leaves: number): number =>
			t < start
				? 0
				: t < there
					? mix(0.03, 1, settle(progress(t, start, there - start))) *
						(1 + (t - start) * 0.12)
					: (1 + (there - start) * 0.12 + (t - there) * 0.12) *
						16 ** fall(progress(t, leaves, 0.34))
		const live = passing(0.02, 0.45, 0.52)
		for (const l of s.live) {
			at(
				{
					glyph: l.glyph,
					x: cx + (l.x - cx) * 1.25,
					y: cy + (l.y - s.live[0].y),
					size: l.size * 1.25,
				},
				live,
				l.glyph,
				Word.live,
			)
		}
		const times = passing(0.36, 0.62, 0.66)
		if (times < 3) {
			place(
				s.times.glyph,
				cx,
				cy,
				s.times.size * times * 1.4,
				t * 2,
				Word.times,
			)
		}
		const arrived = progress(t, 0.62, 0.5)
		const met = t >= 1.74
		const v = fall(progress(t, 1.34, 0.4))
		if (arrived > 0) {
			const z = mix(0.03, 1, settle(arrived))
			s.liverty.forEach((l, i) => {
				if (i !== 2) {
					at(l, z * (1 + tremble(t, 1.74, 20, 8) * 0.05), l.glyph, Word.liberty)
					return
				}
				if (!met) at(l, z, 'B', Word.liberty)
				else {
					const b = progress(t, 1.74, 0.45)
					if (b < 1) {
						at(
							{ ...l, x: mix(l.x, cx, b) },
							(1 - b) ** 2,
							'B',
							Word.liberty,
							b * 5,
						)
					}
				}
				if (v > 0) {
					place(
						'V',
						mix(cx, l.x, v),
						mix(cy, l.y, v),
						l.size * mix(5, 1, settle(v) * 0.35 + v * 0.65),
						(1 - v) * 0.7,
						Word.live,
					)
				}
			})
		}
		s.music.forEach((l, i) => {
			const e = progress(t, 1.92 + Math.abs(i - 2) * 0.07, 0.38)
			if (e <= 0) return
			const z = mix(5, 1, settle(e))
			place(
				l.glyph,
				cx + (l.x - cx) * z,
				cy + (l.y - cy) * z,
				l.size * z,
				0,
				Word.music,
			)
		})
		return progress(t, 1.74, 0.12)
	},
	/** Along the rays from the centre. */
	bleedField(t, { stage: s }) {
		const rays = (value: number): BleedField => ({
			x: s.width / 2,
			y: s.centreY,
			kind: 'rays',
			value,
		})
		return (
			restField(this.end, t, [rays(1), rays(-1), rays(1)]) ??
			rays(t < 1.2 ? 1 : -1)
		)
	},
}

const FILMS: Readonly<Record<OpeningFilm, Film>> = {
	horizon,
	scratch,
	beam,
	signal,
	cross,
	warp,
}

export const filmFill = (film: OpeningFilm): Fill => FILMS[film].fill

/** The second of the film from which LIVERTY MUSIC stands complete. */
export const filmEnd = (film: OpeningFilm): number => FILMS[film].end

/** The strength of the film's own bleed at `t`. */
const bleedAt = ({ bleeds, end }: Film, t: number): number => {
	let strength = 0
	for (const [time, most, width] of bleeds) {
		strength = Math.max(strength, most * pulse(t, time, width))
	}
	const k = restTime(end, t)
	if (k !== null) {
		strength = Math.max(
			strength,
			0.55 * pulse(k, 0.6, 0.22),
			0.75 * pulse(k, 1.05, 0.14),
			0.25 * pulse(k, 1.4, 0.25),
		)
	}
	return strength
}

const tapBleedAt = (tap: Tap | null | undefined, t: number): number => {
	if (!tap) return 0
	const since = t - tap.time
	return since >= 0 && since < TAP_SECONDS
		? 0.95 * (1 - since / TAP_SECONDS)
		: 0
}

const cameraAt = (
	film: Film,
	t: number,
	s: Stage,
	still: boolean,
	scrolled: number,
): Camera => {
	const done = still ? 0 : clamp01((t - film.end - 0.6) / 0.8)
	if (done === 0) {
		return (
			film.camera?.(t, s) ?? {
				zoom: 1,
				tilt: 0,
				x: s.width / 2,
				y: s.height / 2,
			}
		)
	}
	// The finished name breathes, and comes nearer while the visitor scrolls on.
	const zoom = 1 + done * 0.012 * Math.sin((t - film.end) * 0.8)
	const tilt = film.camera?.(t, s).tilt ?? 0
	if (scrolled === 0) return { zoom, tilt, x: s.width / 2, y: s.centreY }
	return {
		zoom: zoom * (1 + done * scrolled * scrolled * 5),
		tilt,
		x: s.liverty[2].x,
		y: s.liverty[2].y - s.livertyHeight * 0.12,
	}
}

/** The picture of a film at `time` seconds. */
export function openingFrame(
	name: OpeningFilm,
	time: number,
	stage: Stage,
	{ still = false, scrolled = 0, tap = null }: FrameOptions = {},
): OpeningFrame {
	const film = FILMS[name]
	const t = still ? STILL_TIME : time
	const { width, height, centreY } = stage
	const camera = cameraAt(film, t, stage, still, scrolled)

	// Close up, the point the camera looks at moves to the middle of the screen.
	const near = clamp01((camera.zoom - 1) / 0.9)
	const originX = mix(camera.x, width / 2, near)
	const originY = mix(camera.y, height / 2, near)
	const cos = Math.cos(camera.tilt)
	const sin = Math.sin(camera.tilt)
	const see: See = (x, y) => {
		const dx = (x - camera.x) * camera.zoom
		const dy = (y - camera.y) * camera.zoom
		return [originX + dx * cos - dy * sin, originY + dx * sin + dy * cos]
	}
	const shot: Shot = { stage, see, camera }

	// The hit shakes the picture and pushes it towards the viewer.
	const since = t - film.hit
	const shake = since > 0 ? Math.exp(-since * 8) * stage.livertySize * 0.07 : 0
	const shakeX = Math.sin(t * 91) * shake
	const shakeY = Math.cos(t * 77) * shake
	const push = since > 0 ? 1 + 0.035 * Math.exp(-since * 5) : 1

	const letters: PlacedLetter[] = []
	const place: Place = (glyph, x, y, size, rotation, word, effects) => {
		if (size < 2) return
		const [seenX, seenY] = see(x, y)
		letters.push({
			...effects,
			glyph,
			x: width / 2 + (seenX - width / 2) * push + shakeX,
			y: centreY + (seenY - centreY) * push + shakeY,
			size: size * camera.zoom * push,
			rotation: rotation + camera.tilt,
			word,
		})
	}
	let fuse = 1
	if (still || t >= film.end + SETTLED) {
		for (const l of stage.liverty) {
			place(l.glyph, l.x, l.y, l.size, 0, Word.live)
		}
		for (const l of stage.music) {
			place(l.glyph, l.x, l.y, l.size, 0, Word.music)
		}
	} else {
		fuse = film.letters(t, shot, place)
	}

	const filmBleed = still ? 0 : bleedAt(film, t)
	const tapBleed = still ? 0 : tapBleedAt(tap, t)
	return {
		time: t,
		letters,
		bleed: Math.min(Math.max(filmBleed, tapBleed), 1),
		// The burst of a tap leaves the tapped point in every direction, for as long
		// as it lasts, also when the film bleeds by itself meanwhile.
		bleedField:
			tap && tapBleed > 0
				? { x: tap.x, y: tap.y, kind: 'rays', value: 1 }
				: film.bleedField(t, shot),
		dropsPieces: film.dropsPieces ?? false,
		fuse,
		hitTime: film.hit,
		hit: clamp01((t - film.hit + 0.02) / 0.14),
		lamp: clamp01((t - 0.04) / 0.12),
		values: film.values?.(t, shot) ?? [0, 0, 0, 0],
		light: film.light?.(t, shot) ?? [0, 0],
		bloom: film.bloom * (stage.portrait ? 0.5 : 1),
	}
}
