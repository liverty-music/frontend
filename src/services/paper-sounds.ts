/**
 * The sounds of handling a paper ticket (timetable "Picking concerts by tearing
 * their tickets", quest-ticket "Paper sounds and vibration"), synthesised: thin paper gives way as many tiny fibre clicks,
 * each a short burst of filtered noise, at irregular times. No audio files.
 */

/** One movement of the paper. */
export type PaperSound =
	/** One perforation giving way while the ticket is pulled. */
	| 'step'
	/** The rest of the tear. */
	| 'rip'
	/** A ticket thrown away. */
	| 'toss'
	/** A torn stub laid down. */
	| 'place'
	/** The next ticket drawn onto the stack. */
	| 'slide'
	/** A rubber stamp brought down on a ticket: a thud under a ticket laid down. */
	| 'stamp'

/** One resonance: noise ringing at `frequency` for `duration` seconds. */
type Grain = (
	at: number,
	frequency: number,
	duration: number,
	amplitude: number,
	options?: { q?: number; pan?: number },
) => void

const random = (from: number, to: number): number =>
	from + Math.random() * (to - from)

/** The loudest a buffer is let be; louder ones are scaled down to it. */
const PEAK = 0.9

function grainsInto(left: Float32Array, right: Float32Array, rate: number) {
	const grain: Grain = (
		at,
		frequency,
		duration,
		amplitude,
		{ q = 2, pan = random(0.3, 0.7) } = {},
	) => {
		const w = (2 * Math.PI * frequency) / rate
		const r = Math.exp(-w / (2 * q))
		const start = Math.floor(at * rate)
		const length = Math.ceil(duration * rate)
		let y1 = 0
		let y2 = 0
		for (let i = 0; i < length; i++) {
			const envelope =
				Math.min(1, i / (rate * 0.0004)) * Math.exp((-5 * i) / length)
			const y =
				(Math.random() * 2 - 1) * (1 - r) +
				2 * r * Math.cos(w) * y1 -
				r * r * y2
			y2 = y1
			y1 = y
			const index = start + i
			if (index < 0 || index >= left.length) continue
			const value = y * Math.sqrt(q) * 2.2 * envelope * amplitude
			left[index] += value * (1 - pan)
			right[index] += value * pan
		}
	}
	return grain
}

const SOUNDS: Record<
	Exclude<PaperSound, 'stamp'>,
	[number, (grain: Grain) => void]
> = {
	step: [
		0.06,
		(grain) => {
			for (let i = 0; i < 5; i++)
				grain(
					random(0, 0.035),
					random(3200, 8000),
					random(0.002, 0.007),
					random(0.15, 0.6),
				)
		},
	],
	rip: [
		0.5,
		(grain) => {
			// Clicks that come faster and louder, over a soft rustle.
			for (let i = 0; i < 170; i++) {
				const x = (i / 170) ** 0.65
				grain(
					x * 0.3 + random(-0.006, 0.006),
					random(2600, 8500),
					random(0.003, 0.0096),
					0.55 * (0.25 + Math.random() ** 3) * (0.5 + x * 0.7),
				)
			}
			for (let i = 0; i < 50; i++)
				grain(random(0, 0.3), random(1560, 11050), random(0.015, 0.05), 0.05, {
					q: 0.7,
				})
			grain(0.3, 4200, 0.03, 0.9, { q: 1 })
		},
	],
	toss: [
		0.35,
		(grain) => {
			for (let i = 0; i < 70; i++) {
				const t = random(0, 0.24)
				grain(
					t,
					5200 - t * 14000,
					0.035,
					0.09 * Math.sin((Math.PI * t) / 0.24),
					{
						q: 0.8,
						pan: 0.5 - t * 1.6,
					},
				)
			}
		},
	],
	place: [
		0.12,
		(grain) => {
			grain(0, 1900, 0.03, 0.7, { q: 1 })
			grain(0.012, 5200, 0.02, 0.3)
		},
	],
	slide: [
		0.12,
		(grain) => {
			for (let i = 0; i < 25; i++)
				grain(random(0, 0.07), random(1200, 3200), 0.02, 0.05, { q: 0.8 })
		},
	],
}

/** The stamp's low thud: a tone dropping from 170 Hz to 48 Hz. */
function playThud(ctx: BaseAudioContext, output: AudioNode): void {
	const tone = ctx.createOscillator()
	const level = ctx.createGain()
	const now = ctx.currentTime
	tone.frequency.setValueAtTime(170, now)
	tone.frequency.exponentialRampToValueAtTime(48, now + 0.11)
	level.gain.setValueAtTime(0.7, now)
	level.gain.exponentialRampToValueAtTime(0.001, now + 0.17)
	tone.connect(level).connect(output)
	tone.start()
	tone.stop(now + 0.2)
}

/** A new take of `sound`, played into `output`. */
export function playPaperSound(
	ctx: BaseAudioContext,
	output: AudioNode,
	sound: PaperSound,
): void {
	if (sound === 'stamp') playThud(ctx, output)
	const [duration, paint] = SOUNDS[sound === 'stamp' ? 'place' : sound]
	const length = Math.ceil(ctx.sampleRate * duration)
	const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
	const channels = [buffer.getChannelData(0), buffer.getChannelData(1)]
	paint(grainsInto(channels[0], channels[1], ctx.sampleRate))
	let peak = 0
	for (const data of channels)
		for (const value of data) peak = Math.max(peak, Math.abs(value))
	if (peak > PEAK)
		for (const data of channels)
			for (let i = 0; i < data.length; i++) data[i] *= PEAK / peak
	const source = ctx.createBufferSource()
	source.buffer = buffer
	source.connect(output)
	source.start()
}
