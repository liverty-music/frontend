import {
	band,
	breathe,
	cut,
	decibels,
	dice,
	envelope,
	follow,
	gain,
	kick,
	master,
	noise,
	type OpeningClips,
	type Points,
	sheet,
	tone,
	wave,
} from './studio'

/*
 * "Rhodes", the sound of Beam. A needle drops on a record; the record is
 * scratched where LIVE and LIBERTY come round and spun back where they meet;
 * then an electric piano plays a low note as LIVERTY settles and the upper chord
 * as the light writes MUSIC. The pitches, overtones and levels were measured on
 * recordings of a Fender Rhodes and a record scratch.
 */

/** The film's moments, in seconds. */
const LIVE_TURNS = 0.03
const LIBERTY_TURNS = 0.74
const WORDS_MEET = 1.38
const LIVERTY_SETTLES = 1.84
const MUSIC_APPEARS = 2.17

/** What a hand does to the record. Levels are in decibels. */
interface Scratch {
	/** The pitch of the groove's tone, in Hz. */
	readonly pitch: Points
	readonly tone: Points
	readonly overtones: readonly number[]
	readonly hiss: Points
	readonly hissFrequency: number
	/** A place in the noise. */
	readonly place: number
}

// prettier-ignore
const LIVE: Scratch = {
	pitch: [[0, 330], [0.025, 262], [0.05, 180], [0.08, 112], [0.11, 72], [0.135, 42], [0.165, 8], [0.19, 42], [0.22, 62], [0.25, 98], [0.27, 145], [0.285, 210], [0.3, 300], [0.315, 380], [0.34, 420]],
	tone: [[0, -26], [0.018, -2], [0.04, -2], [0.08, -3], [0.11, -6], [0.135, -14], [0.165, -26], [0.19, -12], [0.22, -6], [0.25, -3], [0.285, -1], [0.305, -2], [0.318, -14], [0.34, -30]],
	overtones: [1, 0.22, 0.12, 0.05, 0.03, 0.02],
	hiss: [[0, -6], [0.01, -12], [0.02, -32], [0.15, -48], [0.27, -40], [0.296, -24], [0.303, -4], [0.318, -5], [0.33, -40], [0.34, -60]],
	hissFrequency: 2600,
	place: 0.3,
}
// prettier-ignore
const LIBERTY: Scratch = {
	pitch: [[0, 330], [0.02, 285], [0.04, 200], [0.06, 130], [0.08, 75], [0.1, 15], [0.115, 70], [0.13, 140], [0.145, 250], [0.16, 360], [0.172, 430], [0.27, 290]],
	tone: [[0, -12], [0.012, -2], [0.04, -3], [0.06, -3], [0.085, -9], [0.1, -18], [0.115, -7], [0.13, -2], [0.155, -1], [0.166, -4], [0.178, -24], [0.2, -34], [0.27, -40]],
	overtones: [1, 0.22, 0.1, 0.05, 0.03, 0.02],
	hiss: [[0, -6], [0.01, -12], [0.02, -34], [0.1, -48], [0.14, -38], [0.155, -18], [0.16, -4], [0.175, -5], [0.183, -36], [0.27, -60]],
	hissFrequency: 2600,
	place: 0.8,
}
/** The record spun back. */
// prettier-ignore
const BACK: Scratch = {
	pitch: [[0, 40], [0.03, 120], [0.05, 260], [0.08, 395], [0.14, 350], [0.2, 290], [0.25, 240], [0.3, 185], [0.35, 130], [0.4, 78], [0.44, 50]],
	tone: [[0, -20], [0.04, -12], [0.07, -6], [0.14, -7], [0.2, -8], [0.28, -6], [0.35, -7], [0.4, -9], [0.44, -14]],
	overtones: [0.4, 0.55, 0.1, 0.75, 0.05, 0.08, 0.05, 0.8, 0.04, 0.05, 0.05, 0.3, 0.04, 0.04, 0.04, 0.22, 0.02, 0.02, 0.02, 0.14, 0, 0, 0, 0.1],
	hiss: [[0, -30], [0.04, -16], [0.08, -7], [0.2, -8], [0.3, -11], [0.36, -16], [0.44, -26]],
	hissFrequency: 3200,
	place: 1.3,
}

const fromDecibels = (points: Points): Points =>
	points.map(([at, value]) => [at, value <= -60 ? 0 : decibels(value)])

function scratch(
	to: AudioNode,
	at: number,
	hand: Scratch,
	level: number,
): void {
	const record = gain(to, level)
	const seconds = hand.pitch[hand.pitch.length - 1][0]
	const groove = tone(
		envelope(record, at, fromDecibels(hand.tone)),
		0,
		at,
		seconds,
		wave(to.context, hand.overtones, 0.6),
	)
	follow(groove.frequency, at, hand.pitch)
	const hiss = envelope(record, at, fromDecibels(hand.hiss))
	noise(band(hiss, hand.hissFrequency, 0.5), at, seconds, hand.place)
}

/** The dust of the record: a faint hiss, and a crackle. */
function dust(to: AudioNode, seconds: number): void {
	const level = envelope(cut(cut(to, 'highpass', 250), 'lowpass', 7500), 0, [
		[0, 0],
		[0.05, 1],
		[3, 1],
		[4, 0],
	])
	noise(band(gain(level, 0.0085), 2600, 0.4), 0, seconds, 0)

	const random = dice(8)
	const { context } = to
	const crackle = context.createBuffer(
		2,
		seconds * context.sampleRate,
		context.sampleRate,
	)
	const sides = [crackle.getChannelData(0), crackle.getChannelData(1)]
	const click = 30
	for (let n = 0; n < 120; n++) {
		const start = Math.floor(random() * (crackle.length - click))
		const loudness = 0.02 + 0.2 * random() ** 5
		const right = random()
		for (let i = 0; i < click; i++) {
			const sample = loudness * Math.exp(-i / 6) * Math.cos(i * 0.9)
			sides[0][start + i] += sample * (1 - right)
			sides[1][start + i] += sample * right
		}
	}
	const source = context.createBufferSource()
	source.buffer = crackle
	source.connect(level)
	source.start(0)
}

/** The needle touches the record and drops into the groove at 0.2 seconds. */
function needle(to: AudioNode): void {
	const seconds = 0.37
	const level = gain(to, 0.0426)
	// prettier-ignore
	const rub = envelope(level, 0, [[0, 0.02], [0.05, 0.2], [0.06, 1], [0.12, 1.9], [0.158, 2.3], [0.165, 0.2], [seconds, 0.1]])
	noise(band(cut(rub, 'lowpass', 7500), 2600, 0.35), 0, seconds, 0.5)
	// prettier-ignore
	const drop = envelope(level, 0, [[0, 0], [0.196, 0], [0.2, 9], [0.212, 7], [0.232, 0]])
	noise(band(cut(drop, 'lowpass', 7500), 1000, 0.3), 0, seconds, 1)
	// prettier-ignore
	const thump = envelope(level, 0, [[0, 0], [0.198, 0], [0.205, 4], [0.24, 0]])
	tone(thump, 85, 0, seconds)
}

/** Both words spin back into one, over the low rumble of the hand. */
function spinBack(to: AudioNode): void {
	// prettier-ignore
	const swell = envelope(to, WORDS_MEET, [[0, 0.55], [0.12, 1], [0.36, 0.9], [0.44, 0]])
	scratch(swell, WORDS_MEET, BACK, 0.204)
	// prettier-ignore
	const rumble = envelope(swell, WORDS_MEET, [[0, 0.05], [0.1, 0.16], [0.44, 0.05]])
	noise(cut(rumble, 'lowpass', 110), WORDS_MEET, 0.44, 1.5)
}

/** A key of the electric piano: its overtones, and how far each is into them. */
interface Key {
	readonly frequency: number
	readonly overtones: readonly number[]
	readonly phase: number
}
const F3: Key = {
	frequency: 175.45,
	overtones: [-7, 0, -19, -44, -45, -40].map(decibels),
	phase: 0.3,
}
const C_SHARP_4: Key = {
	frequency: 277.6,
	overtones: [-4, -19, -36, -50].map(decibels),
	phase: 1.9,
}
const C5: Key = {
	frequency: 523.3,
	overtones: [3, -21, -45].map(decibels),
	phase: 3.1,
}
/** The level of the piano in the mix. */
const PIANO = 0.0985

const play = (to: AudioNode, key: Key, at: number, seconds: number) =>
	tone(
		to,
		key.frequency,
		at,
		seconds,
		wave(to.context, key.overtones, key.phase),
	)

/** The hammer's touch on a tine. */
function touch(to: AudioNode, at: number, level: number): void {
	const fading = gain(to, 0)
	fading.gain.setValueAtTime(level, at)
	fading.gain.setTargetAtTime(0, at, 0.006)
	noise(band(fading, 1100, 0.8), at, 0.05, 1.7)
}

/** The low note, on a kick. Like a record, it comes up to its speed. */
function lowNote(to: AudioNode): void {
	const at = LIVERTY_SETTLES
	kick(to, at, {
		frequency: 43.65,
		drop: 1.8,
		seconds: 1.4,
		decay: 0.28,
		level: 0.3,
	})
	const level = gain(to, 0)
	level.gain.setValueAtTime(0, at)
	level.gain.linearRampToValueAtTime(PIANO * 1.2, at + 0.004)
	level.gain.setTargetAtTime(PIANO * 0.95, at + 0.004, 0.05)
	level.gain.setValueAtTime(PIANO * 0.95, at + 0.31)
	level.gain.linearRampToValueAtTime(0, at + 0.34)
	const note = play(level, F3, at, 0.34)
	note.detune.setValueAtTime(-70, at)
	note.detune.setTargetAtTime(0, at, 0.064)
	touch(level, at, 0.4)
}

function chord(to: AudioNode, at: number, seconds: number): void {
	const piano = gain(to, PIANO)
	for (const key of [F3, C_SHARP_4, C5]) {
		const level = gain(piano, 0)
		level.gain.setValueAtTime(0, at)
		level.gain.linearRampToValueAtTime(1.15, at + 0.006)
		level.gain.setTargetAtTime(0.86, at + 0.006, 0.09)
		level.gain.setTargetAtTime(0, at + 0.3, 1.9)
		play(level, key, at, seconds)
	}
	// The bell of the highest key, gone at once.
	const bell = gain(piano, 0)
	bell.gain.setValueAtTime(0, at)
	bell.gain.linearRampToValueAtTime(decibels(-9), at + 0.004)
	bell.gain.setTargetAtTime(0, at + 0.004, 0.11)
	tone(bell, C5.frequency * 2, at, seconds)
	touch(piano, at, 0.5)
}

async function film(): Promise<AudioBuffer> {
	const seconds = 4.2
	const paper = sheet(seconds)
	const mix = master(paper, {
		level: 1.197,
		room: { seconds: 0.5, level: 0.07 },
		fade: [3.5, 4.1],
	})
	await breathe()
	dust(mix, seconds)
	needle(mix)
	await breathe()
	scratch(mix, LIVE_TURNS, LIVE, 0.1485)
	scratch(mix, LIBERTY_TURNS, LIBERTY, 0.1504)
	spinBack(mix)
	await breathe()
	lowNote(mix)
	// prettier-ignore
	chord(envelope(mix, MUSIC_APPEARS, [[0, 1], [0.7, 0.8], [1.7, 0]]), MUSIC_APPEARS, 1.75)
	return paper.startRendering()
}

/** The chord alone, short. */
async function tap(): Promise<AudioBuffer> {
	const paper = sheet(0.85)
	const mix = master(paper, {
		level: 1.124,
		room: { seconds: 0.35, level: 0.08 },
	})
	await breathe()
	// prettier-ignore
	chord(envelope(mix, 0, [[0, 1], [0.12, 0.8], [0.5, 0]]), 0, 0.5)
	return paper.startRendering()
}

export async function makeRhodes(): Promise<OpeningClips> {
	const made = film()
	await breathe()
	const [filmClip, tapClip] = await Promise.all([made, tap()])
	return { film: filmClip, tap: tapClip }
}
