/**
 * What the sounds of the opening films are built with: voices, envelopes,
 * filters and a room, made from Web Audio nodes alone (no audio files). A sound
 * is rendered once into an `AudioBuffer`, which then starts at any moment of
 * the film. Every helper adds its nodes in front of the node it is given.
 */

/** A film's sound, and the short one of a tap on its finished name. */
export interface OpeningClips {
	readonly film: AudioBuffer
	readonly tap: AudioBuffer
}

/** A line through these moments (seconds) and values. */
export type Points = readonly (readonly [at: number, value: number])[]

const SAMPLE_RATE = 48_000

export const decibels = (value: number): number => 10 ** (value / 20)

/** Random numbers between 0 and 1, the same ones for the same seed. */
export function dice(seed: number): () => number {
	let state = seed
	return () => {
		state = (state + 0x6d2b79f5) | 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/** A stereo sheet of this length to write a sound on. */
export const sheet = (seconds: number): OfflineAudioContext =>
	new OfflineAudioContext(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE)

/**
 * Gives the browser the main thread for a moment. The film plays on while its
 * sound is made, and a picture is late when a sound is written in one go.
 */
export const breathe = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve))

/** Moves `param` along `points`, which begin at `at`. */
export function follow(param: AudioParam, at: number, points: Points): void {
	param.setValueAtTime(points[0][1], at + points[0][0])
	for (const [time, value] of points.slice(1)) {
		param.linearRampToValueAtTime(value, at + time)
	}
}

export function gain(to: AudioNode, value: number): GainNode {
	const node = to.context.createGain()
	node.gain.value = value
	node.connect(to)
	return node
}

/** A gain that moves along `points`, which begin at `at`; silent before. */
export function envelope(to: AudioNode, at: number, points: Points): GainNode {
	const node = gain(to, 0)
	follow(node.gain, at, points)
	return node
}

/** Cuts what is above or below `frequency`, by 12 dB an octave. */
export function cut(
	to: AudioNode,
	type: 'lowpass' | 'highpass',
	frequency: number,
	q = Math.SQRT1_2,
): BiquadFilterNode {
	const node = to.context.createBiquadFilter()
	node.type = type
	node.frequency.value = frequency
	// For these two types the browser takes Q in decibels.
	node.Q.value = 20 * Math.log10(q)
	node.connect(to)
	return node
}

/** Keeps what is around `frequency`. */
export function band(
	to: AudioNode,
	frequency: number,
	q: number,
): BiquadFilterNode {
	const node = to.context.createBiquadFilter()
	node.type = 'bandpass'
	node.frequency.value = frequency
	node.Q.value = q
	node.connect(to)
	return node
}

/** Bends the wave by `shape`, for input between -reach and +reach. */
export function bend(
	to: AudioNode,
	reach: number,
	shape: (x: number) => number,
): AudioNode {
	const node = to.context.createWaveShaper()
	const middle = 2048
	node.curve = Float32Array.from({ length: middle * 2 + 1 }, (_, i) =>
		shape((i / middle - 1) * reach),
	)
	node.connect(to)
	return gain(node, 1 / reach)
}

/**
 * A wave with these overtones: their amplitudes, the fundamental first, each
 * `phase` radians of its own into its cycle.
 */
export function wave(
	context: BaseAudioContext,
	overtones: readonly number[],
	phase = 0,
): PeriodicWave {
	const at = (f: (x: number) => number) =>
		Float32Array.from([0, ...overtones], (a, i) => a * f(phase * i))
	return context.createPeriodicWave(at(Math.sin), at(Math.cos), {
		disableNormalization: true,
	})
}

/** A tone of `shape`, a pure one without it. */
export function tone(
	to: AudioNode,
	frequency: number,
	at: number,
	seconds: number,
	shape?: PeriodicWave,
): OscillatorNode {
	const node = to.context.createOscillator()
	if (shape) node.setPeriodicWave(shape)
	node.frequency.value = frequency
	node.connect(to)
	node.start(at)
	node.stop(at + seconds)
	return node
}

const NOISE_SECONDS = 2
let noiseBuffer: AudioBuffer | null = null

/**
 * Two seconds of white noise with a level (RMS) of 1, each side its own. Made
 * once: a buffer belongs to no context, and making one holds the main thread.
 */
function whiteNoise(context: BaseAudioContext): AudioBuffer {
	if (noiseBuffer) return noiseBuffer
	const buffer = context.createBuffer(
		2,
		NOISE_SECONDS * SAMPLE_RATE,
		SAMPLE_RATE,
	)
	const random = dice(5)
	const peak = Math.sqrt(3)
	for (const side of [0, 1]) {
		const data = buffer.getChannelData(side)
		for (let i = 0; i < data.length; i++) data[i] = (random() * 2 - 1) * peak
	}
	noiseBuffer = buffer
	return buffer
}

/** Noise, from a place of its own in the shared buffer. */
export function noise(
	to: AudioNode,
	at: number,
	seconds: number,
	place: number,
): void {
	const node = to.context.createBufferSource()
	node.buffer = whiteNoise(to.context)
	node.loop = true
	node.connect(to)
	node.start(at, place)
	node.stop(at + seconds)
}

/** A part of `clip` with soft edges, from the moment `from` of it. */
export function excerpt(
	to: AudioNode,
	clip: AudioBuffer,
	part: {
		readonly from: number
		readonly at: number
		readonly seconds: number
		readonly level: number
		readonly attack?: number
		readonly release?: number
	},
): void {
	const { from, at, seconds, level, attack = 0.002, release = 0.006 } = part
	const edges = envelope(to, at, [
		[0, 0],
		[attack, level],
		[seconds - release, level],
		[seconds, 0],
	])
	const node = to.context.createBufferSource()
	node.buffer = clip
	node.connect(edges)
	node.start(at, from, seconds)
}

/** A kick: a pure tone that falls onto `frequency` and dies away. */
export function kick(
	to: AudioNode,
	at: number,
	hit: {
		readonly frequency: number
		/** How many times higher it starts. */
		readonly drop: number
		readonly seconds: number
		/** The time in which it loses 63% of its level. */
		readonly decay: number
		readonly level: number
	},
): void {
	const attack = 0.003
	const fading = gain(to, 0)
	fading.gain.setValueAtTime(0, at)
	fading.gain.linearRampToValueAtTime(hit.level, at + attack)
	fading.gain.exponentialRampToValueAtTime(
		hit.level * Math.exp((attack - hit.seconds) / hit.decay),
		at + hit.seconds,
	)
	const body = tone(
		bend(fading, 1.05, (x) => Math.tanh(1.8 * x)),
		hit.frequency,
		at,
		hit.seconds,
	)
	body.frequency.setValueAtTime(hit.frequency * hit.drop, at)
	body.frequency.setTargetAtTime(hit.frequency, at, 0.022)
}

/** The sound of an empty room: noise that dies away, without highs and lows. */
function echo(context: BaseAudioContext, seconds: number): AudioBuffer {
	const length = Math.ceil(seconds * 1.3 * SAMPLE_RATE)
	const buffer = context.createBuffer(2, length, SAMPLE_RATE)
	const source = whiteNoise(context)
	const pole = (frequency: number): number =>
		1 - Math.exp((-2 * Math.PI * frequency) / SAMPLE_RATE)
	const dark = pole(2600)
	const thin = pole(160)
	// After `seconds` the noise has lost 60 dB.
	const fade = Math.exp(-6.9 / (seconds * SAMPLE_RATE))
	for (const side of [0, 1]) {
		const from = source.getChannelData(side)
		const data = buffer.getChannelData(side)
		let level = 1
		let once = 0
		let twice = 0
		let lows = 0
		let energy = 0
		for (let i = 0; i < length; i++) {
			once += dark * (from[i] * level - once)
			twice += dark * (once - twice)
			lows += thin * (twice - lows)
			data[i] = twice - lows
			energy += data[i] ** 2
			level *= fade
		}
		const scale = 1 / Math.sqrt(energy)
		for (let i = 0; i < length; i++) data[i] *= scale
	}
	return buffer
}

/** Above 0.6 the wave bends softly, so that it never reaches 0.92. */
const ceiling = (x: number): number => {
	const over = Math.abs(x) - 0.6
	return over > 0 ? Math.sign(x) * (0.6 + 0.32 * Math.tanh(over / 0.32)) : x
}

/**
 * The last steps of a mix, in front of the sheet's output: a room, the fade to
 * silence, the level and a soft ceiling.
 */
export function master(
	sheet: OfflineAudioContext,
	mix: {
		/** Sets the loudness of the finished sound. */
		readonly level: number
		readonly room: { readonly seconds: number; readonly level: number }
		/** When the last of it fades; without it the sound ends by itself. */
		readonly fade?: readonly [from: number, to: number]
	},
): AudioNode {
	const loud = gain(
		cut(bend(sheet.destination, 8, ceiling), 'highpass', 32),
		mix.level,
	)
	const fading = gain(loud, 1)
	if (mix.fade) {
		const [from, to] = mix.fade
		fading.gain.setValueCurveAtTime(
			Float32Array.from({ length: 64 }, (_, i) => (1 - i / 63) ** 1.6),
			from,
			to - from,
		)
	}
	const room = sheet.createConvolver()
	room.normalize = false
	room.buffer = echo(sheet, mix.room.seconds)
	room.connect(gain(fading, mix.room.level))
	const input = gain(fading, 1)
	input.connect(room)
	return input
}
