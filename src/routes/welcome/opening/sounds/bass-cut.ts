import {
	bend,
	breathe,
	cut,
	dice,
	envelope,
	excerpt,
	gain,
	kick,
	master,
	type OpeningClips,
	type Points,
	sheet,
	tone,
	wave,
} from './studio'

/*
 * "Bass Cut", the sound of Signal. A synth bass is cut to pieces as the picture
 * is: it sounds while the picture tears, and opens when MUSIC appears. Its
 * voices were measured on a recording of a synth bass.
 */

/** One picture of the film: every cut falls between two. */
const PICTURE = 1 / 24

/** The film's moments, in seconds. */
const LIVE_APPEARS = 0.0625
const LIVE_STANDS = 0.2083
const LIBERTY_APPEARS = 0.4583
const LIBERTY_STANDS = 0.5833
const WORDS_SLIDE = 1.06
const WORDS_STUTTER = 1.3333
const LIVERTY_APPEARS = 1.9167
const LIVERTY_STANDS = 2.0417

/** When the picture tears, how strongly, and for how long before and after. */
const TEARS = [
	[0.12, 0.6, 0.16],
	[0.5, 0.6, 0.16],
	[1.2, 0.35, 0.16],
	[1.62, 0.3, 0.3],
	[1.92, 1, 0.2],
	[2.42, 0.45, 0.2],
] as const

/* ---------- The bass ---------- */

/** A note is three saws a little apart: the frequency (Hz) and level of each. */
type Note = readonly (readonly [frequency: number, level: number])[]
const C2: Note = [
	[64.45, 0.8],
	[65.35, 1],
	[66.28, 0.8],
]
const G2: Note = [
	[96.6, 0.7],
	[97.95, 1],
	[99.2, 0.8],
]

/** The bass runs in for one cycle of its lowest saw before it is used. */
const RUN_IN = 1 / 60
const BASS_SECONDS = 2
/** The level of the overtones a phone's small speaker plays. */
const HARMONICS = 0.235

/** A bass sound: the same voices, driven harder or softer. */
interface Reading {
	readonly c2: number
	readonly g2: number
	readonly drive: number
	/** What is above it is cut (Hz). */
	readonly top: number
	/** The level of the driven wave, from which the overtones are made. */
	readonly body: number
	readonly loudness: number
}
// prettier-ignore
const LIVE: Reading = { c2: 0.12, g2: 0, drive: 7, top: 1500, body: 0.143, loudness: 1.15 }
// prettier-ignore
const LIBERTY: Reading = { c2: 0, g2: 0.12, drive: 7, top: 2600, body: 0.13, loudness: 1.08 }
// prettier-ignore
const WHOLE: Reading = { c2: 0.12, g2: 0.06, drive: 6, top: 3200, body: 0.15, loudness: 1.3 }

/**
 * Plays the saws of `note`, each side with starts of its own. A saw starts up to
 * one cycle early instead of being a wave of its own, because the browser holds
 * the main thread to build each wave.
 */
function saws(
	to: AudioNode,
	note: Note,
	saw: PeriodicWave,
	seed: number,
): void {
	const random = dice(seed)
	const sides = to.context.createChannelMerger(2)
	sides.connect(to)
	for (const side of [0, 1]) {
		for (const [frequency, loudness] of note) {
			const level = to.context.createGain()
			level.gain.value = loudness
			level.connect(sides, 0, side)
			const at = RUN_IN - random() / frequency
			tone(level, frequency, at, RUN_IN + BASS_SECONDS - at, saw)
		}
	}
}

async function bass(reading: Reading): Promise<AudioBuffer> {
	const paper = sheet(RUN_IN + BASS_SECONDS)
	const sum = gain(paper.destination, reading.loudness)
	const body = gain(sum, 1)
	// A phone plays little below 400 Hz. It plays these overtones, and the ear
	// completes the low note.
	const upper = cut(gain(sum, HARMONICS), 'lowpass', 2400)
	const steep = cut(
		cut(upper, 'highpass', 500, 0.5412),
		'highpass',
		500,
		1.3066,
	)
	body.connect(bend(steep, 4, (x) => Math.tanh(x * 20)))

	const driven = bend(
		cut(body, 'lowpass', reading.top),
		1,
		(x) => Math.tanh(x * reading.drive) * reading.body,
	)
	const saw = wave(
		paper,
		Array.from({ length: 48 }, (_, i) => 0.62 / (i + 1) ** 1.05),
	)
	if (reading.c2) saws(gain(driven, reading.c2), C2, saw, 31)
	if (reading.g2) saws(gain(driven, reading.g2), G2, saw, 32)
	return paper.startRendering()
}

/* ---------- The cuts ---------- */

/** A piece of a reading that sounds as it is. Its times count without the run-in. */
const piece: typeof excerpt = (to, clip, part) =>
	excerpt(to, clip, { ...part, from: part.from + RUN_IN })

/** How strongly the picture tears at this moment of the film, 0 to 1. */
const tearing = (time: number): number =>
	Math.max(
		...TEARS.map(
			([at, strength, width]) =>
				strength * Math.max(0, 1 - Math.abs(time - at) / width),
		),
	)

/**
 * The bass while the picture tears: with every picture, each side jumps to a
 * place of its own in `clip`, as the lines of the picture do.
 */
function torn(
	to: AudioNode,
	clip: AudioBuffer,
	tear: {
		/** The film's moments it lasts from and to. */
		readonly from: number
		readonly to: number
		/** When it starts in this sound, if not at `from`. */
		readonly at?: number
		readonly level: number
		/** How far the jumps go at most (seconds). */
		readonly spread?: number
		readonly seed: number
	},
): void {
	const { at = tear.from, level, spread = 0.1 } = tear
	const random = dice(tear.seed)
	const first = Math.round(tear.from / PICTURE)
	const pictures = Math.round(tear.to / PICTURE) - first
	const sides = to.context.createChannelMerger(2)
	sides.connect(to)
	const cross = 0.003
	for (let n = 0; n < pictures; n++) {
		const strength = tearing((first + n) * PICTURE)
		for (const side of [0, 1]) {
			const jump = random() * strength * spread + side * 0.004 * strength
			const split = to.context.createChannelSplitter(2)
			split.connect(sides, side, side)
			piece(split, clip, {
				from: n * PICTURE + jump,
				at: at + n * PICTURE,
				seconds: PICTURE + cross,
				level,
				attack: cross,
				release: cross,
			})
		}
	}
}

/** LIVE cuts in close, then stands; LIBERTY does the same. */
function words(to: AudioNode, live: AudioBuffer, liberty: AudioBuffer): void {
	const level = 1.75
	const standing = 0.12
	torn(to, live, { from: LIVE_APPEARS, to: LIVE_STANDS, level, seed: 2 })
	piece(cut(to, 'lowpass', 700), live, {
		from: 0.2,
		at: LIVE_STANDS,
		seconds: 0.22,
		level: standing,
		release: 0.05,
	})
	torn(to, liberty, {
		from: LIBERTY_APPEARS,
		to: LIBERTY_STANDS,
		level,
		seed: 5,
	})
	piece(cut(to, 'lowpass', 900), liberty, {
		from: 0.2,
		at: LIBERTY_STANDS,
		seconds: 0.42,
		level: standing,
		release: 0.2,
	})
}

/** The words slide into each other, and the V will not come through. */
function collision(
	to: AudioNode,
	live: AudioBuffer,
	liberty: AudioBuffer,
): void {
	const seconds = 0.27
	const rise = gain(cut(to, 'lowpass', 2200), 0)
	rise.gain.setValueCurveAtTime(
		Float32Array.from({ length: 128 }, (_, i) => {
			const time = (i / 127) * seconds
			const level =
				time < 0.24
					? 0.05 + (0.95 * time) / 0.24
					: 1 - ((time - 0.24) / 0.03) * 0.1
			return level ** 1.3
		}),
		WORDS_SLIDE,
		seconds,
	)
	for (const clip of [live, liberty]) {
		piece(rise, clip, {
			from: 0,
			at: WORDS_SLIDE,
			seconds,
			level: 1.75,
			attack: 0.01,
			release: 0.004,
		})
	}

	// The same piece again and again, faster and louder.
	const steps = [1 / 8, 1 / 8, 1 / 12, 1 / 12, 1 / 24]
	const span = 1.875 - WORDS_STUTTER
	let time = 0
	for (let n = 0; time < span - 1e-6; n++) {
		const step = steps[Math.min(n, steps.length - 1)]
		piece(to, live, {
			from: 0.3,
			at: WORDS_STUTTER + time,
			seconds: step * 0.72,
			level: 1.05 * (0.55 + (0.45 * time) / span),
			release: 0.012,
		})
		time += step
	}
}

/** LIVERTY stands, MUSIC tears twice, and all is still. */
// prettier-ignore
const ENDING: Points = [[0, 1], [0.37, 0.9], [0.372, 0.32], [0.41, 0.32], [0.412, 0.88], [0.46, 0.88], [0.462, 0.4], [0.5, 0.4], [0.502, 0.92], [0.6, 0.9], [0.8, 0.675], [1, 0.45], [1.2, 0.225], [1.4, 0]]

/** Everything breaks for three pictures, and the name stands. */
function name(to: AudioNode, whole: AudioBuffer): void {
	kick(to, LIVERTY_APPEARS, {
		frequency: 65.4,
		drop: 1.6,
		seconds: 1.6,
		decay: 0.34,
		level: 0.32,
	})
	torn(to, whole, {
		from: LIVERTY_APPEARS,
		to: LIVERTY_STANDS,
		level: 0.95,
		spread: 0.18,
		seed: 9,
	})
	const ending = envelope(
		to,
		LIVERTY_STANDS,
		ENDING.map(([at, level]) => [at, level ** 1.2]),
	)
	piece(ending, whole, { from: 0, at: LIVERTY_STANDS, seconds: 1.6, level: 1 })
}

async function film(
	live: AudioBuffer,
	liberty: AudioBuffer,
	whole: AudioBuffer,
): Promise<AudioBuffer> {
	const paper = sheet(4.2)
	const mix = master(paper, {
		level: 1.065,
		room: { seconds: 0.55, level: 0.1 },
		fade: [3.2, 3.7],
	})
	await breathe()
	words(mix, live, liberty)
	collision(mix, live, liberty)
	await breathe()
	name(mix, whole)
	return paper.startRendering()
}

/** LIBERTY's tear alone. */
async function tap(liberty: AudioBuffer): Promise<AudioBuffer> {
	const paper = sheet(0.48)
	const mix = master(paper, {
		level: 0.883,
		room: { seconds: 0.35, level: 0.08 },
	})
	await breathe()
	torn(mix, liberty, { from: 0.0833, to: 0.2083, at: 0, level: 1, seed: 4 })
	return paper.startRendering()
}

export async function makeBassCut(): Promise<OpeningClips> {
	const readings: Promise<AudioBuffer>[] = []
	for (const reading of [LIVE, LIBERTY, WHOLE]) {
		readings.push(bass(reading))
		await breathe()
	}
	const [live, liberty, whole] = await Promise.all(readings)
	const made = film(live, liberty, whole)
	await breathe()
	const [filmClip, tapClip] = await Promise.all([made, tap(liberty)])
	return { film: filmClip, tap: tapClip }
}
