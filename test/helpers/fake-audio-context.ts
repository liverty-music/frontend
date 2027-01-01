import { vi } from 'vitest'

/** A Web Audio node or parameter that takes every call. */
const node = () => ({
	connect: vi.fn(),
	disconnect: vi.fn(),
	start: vi.fn(),
	stop: vi.fn(),
	type: '',
	buffer: null as unknown,
	frequency: param(),
	gain: param(),
	Q: param(),
	onended: null,
})
const param = () => ({
	value: 1,
	setValueAtTime: vi.fn(),
	linearRampToValueAtTime: vi.fn(),
	exponentialRampToValueAtTime: vi.fn(),
})

/**
 * An AudioContext that starts suspended, as one created outside a gesture.
 * `created` lists the contexts the code under test made: stub the global with
 * `vi.stubGlobal('AudioContext', FakeAudioContext)` and empty the list first.
 */
export class FakeAudioContext {
	static created: FakeAudioContext[] = []
	public state: AudioContextState = 'suspended'
	public readonly sampleRate = 48_000
	public readonly currentTime = 0
	/** The delay until a sound is heard, in seconds. */
	public outputLatency = 0
	public readonly destination = {}
	public readonly gains: ReturnType<typeof node>[] = []
	public readonly resume = vi.fn(async () => {
		this.state = 'running'
	})
	public readonly suspend = vi.fn(async () => {
		this.state = 'suspended'
	})
	public readonly createBuffer = vi.fn((_c: number, length: number) => ({
		getChannelData: () => new Float32Array(length),
	}))
	public readonly createOscillator = vi.fn(node)
	public readonly createBiquadFilter = vi.fn(node)
	public readonly sources: ReturnType<typeof node>[] = []
	public readonly createBufferSource = vi.fn(() => {
		const source = node()
		this.sources.push(source)
		return source
	})

	constructor() {
		FakeAudioContext.created.push(this)
	}

	createGain() {
		const gain = node()
		this.gains.push(gain)
		return gain
	}
}
