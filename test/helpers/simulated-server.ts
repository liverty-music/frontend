/**
 * A server whose calls overlap in a random but repeatable order. Each call goes
 * through two steps, any time apart: the server handles it, and its answer
 * reaches the app.
 */
export class SimulatedServer {
	private readonly underWay: (() => boolean)[] = []

	/** `random` answers a number from 0 up to 1. */
	constructor(private readonly random: () => number) {}

	/** Sends a call; `handle` runs when the server handles it and may throw. */
	public call<T>(handle: () => T): Promise<T> {
		const { promise, resolve, reject } = Promise.withResolvers<T>()
		let answer: (() => void) | null = null
		this.underWay.push(() => {
			if (answer) {
				answer()
				return true
			}
			try {
				const result = handle()
				answer = () => resolve(result)
			} catch (err) {
				answer = () => reject(err)
			}
			return false
		})
		return promise
	}

	/** Moves one call, picked at random, one step on; false when none is left. */
	public async step(): Promise<boolean> {
		if (this.underWay.length === 0) return false
		const i = Math.floor(this.random() * this.underWay.length)
		if (this.underWay[i]()) this.underWay.splice(i, 1)
		await reactions()
		return true
	}
}

/** Lets the app react to an answer, sending the next call included. */
export async function reactions(): Promise<void> {
	for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** Numbers from 0 up to 1, the same ones for the same seed (mulberry32). */
export function seededRandom(seed: number): () => number {
	let state = seed
	return () => {
		state = (state + 0x6d2b79f5) | 0
		let t = Math.imul(state ^ (state >>> 15), 1 | state)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}
