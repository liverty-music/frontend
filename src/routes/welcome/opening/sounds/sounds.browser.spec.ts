import { beforeAll, describe, expect, it } from 'vitest'

import { makeBassCut } from './bass-cut'
import { makeRhodes } from './rhodes'
import type { OpeningClips } from './studio'

/** Nobody hears a test, so these measure what was settled by ear. */
describe('the sounds of Beam and Signal', () => {
	let beam: OpeningClips
	let signal: OpeningClips

	beforeAll(async () => {
		;[beam, signal] = await Promise.all([makeRhodes(), makeBassCut()])
	}, 60_000)

	const clip = (name: string): AudioBuffer =>
		({
			beam: beam.film,
			'beam tap': beam.tap,
			signal: signal.film,
			'signal tap': signal.tap,
		})[name]!

	/** The level in decibels between two moments, both sides together. */
	function level(buffer: AudioBuffer, from = 0, to = buffer.duration): number {
		let sum = 0
		for (const side of [0, 1]) {
			const part = buffer
				.getChannelData(side)
				.subarray(from * buffer.sampleRate, to * buffer.sampleRate)
			sum += part.reduce((s, x) => s + x * x, 0) / part.length
		}
		return 10 * Math.log10(sum)
	}

	async function through(
		buffer: AudioBuffer,
		filters: BiquadFilterOptions[],
	): Promise<AudioBuffer> {
		const context = new OfflineAudioContext(2, buffer.length, buffer.sampleRate)
		const source = new AudioBufferSourceNode(context, { buffer })
		filters
			.reduce<AudioNode>(
				(node, options) => node.connect(new BiquadFilterNode(context, options)),
				source,
			)
			.connect(context.destination)
		source.start()
		return context.startRendering()
	}

	/**
	 * The loudness in LUFS (ITU-R BS.1770): highs count more, and quiet blocks of
	 * 0.4 seconds (0.1 in a sound that short) do not count. The browser's filters come close to its weighting.
	 */
	async function loudness(buffer: AudioBuffer): Promise<number> {
		const weighted = await through(buffer, [
			{ type: 'highshelf', frequency: 1500, gain: 4 },
			{ type: 'highpass', frequency: 38, Q: -6 },
		])
		const length = buffer.duration > 0.5 ? 0.4 : 0.1
		const blocks: number[] = []
		for (let at = 0; at + length <= buffer.duration; at += length / 4)
			blocks.push(10 ** (level(weighted, at, at + length) / 10))
		const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
		const heard = blocks.filter((x) => x > 10 ** -6.93)
		const gate = mean(heard) / 10
		return -0.691 + 10 * Math.log10(mean(heard.filter((x) => x > gate)))
	}

	it.each([
		['beam', 0],
		['beam tap', 0],
		// LIVE appears 1.5 pictures into the film.
		['signal', 0.0625],
		['signal tap', 0],
	])('%s begins when its film does', (name, begins) => {
		const sound = clip(name)
		const first = sound
			.getChannelData(0)
			.findIndex((sample) => Math.abs(sample) > 1e-3)
		expect(first).toBeGreaterThanOrEqual(0)
		expect(Math.abs(first / sound.sampleRate - begins)).toBeLessThan(0.01)
	})

	// Two films are compared, so neither may be the louder one.
	it.each([
		['beam', -18],
		['signal', -18],
		['beam tap', -22],
		['signal tap', -22],
	])(
		'%s is as loud as its counterpart, and never distorts',
		async (name, lufs) => {
			const sound = clip(name)
			expect(Math.abs((await loudness(sound)) - lufs)).toBeLessThan(1)
			const peak = Math.max(
				...[0, 1].map((side) =>
					sound
						.getChannelData(side)
						.reduce((max, x) => Math.max(max, Math.abs(x)), 0),
				),
			)
			expect(peak).toBeLessThan(0.93)
		},
	)

	it.each(['beam', 'signal'])(
		'%s is heard on a phone, whose speaker plays little below 400 Hz',
		async (name) => {
			const sound = clip(name)
			const phone = await through(sound, [
				{ type: 'highpass', frequency: 400, Q: -5.3 },
				{ type: 'highpass', frequency: 400, Q: 2.3 },
			])
			expect((await loudness(sound)) - (await loudness(phone))).toBeLessThan(5)
		},
	)

	it.each([
		['beam', 'LIBERTY comes round', [0.4, 0.72], [0.74, 1]],
		['beam', 'the words meet', [1.1, 1.36], [1.38, 1.82]],
		['signal', 'LIBERTY appears', [0.22, 0.45], [0.46, 0.58]],
		['signal', 'the words slide', [0.6, 1.05], [1.08, 1.33]],
	] as const)('%s is still until %s', (name, _moment, before, after) => {
		const rise = level(clip(name), ...after) - level(clip(name), ...before)
		expect(rise).toBeGreaterThan(15)
	})
})
