import { DI } from 'aurelia'

export const IStartUpGate = DI.createInterface<IStartUpGate>(
	'IStartUpGate',
	(x) => x.singleton(StartUpGate),
)

export interface IStartUpGate extends StartUpGate {}

/**
 * Work that can wait for the first screen's start-up to end: importing the
 * other screens' modules, which takes a long task for each. A screen whose
 * entrance has a frame budget (Discovery's bubble field, discovery spec "Frame
 * budget holds") holds the gate while it runs, so none of that work lands
 * inside the entrance. The gate is open while nothing holds it. A hold ends by
 * itself after its ceiling, so a screen that never finishes (its read failed,
 * nothing was drawn) cannot keep the other screens from loading.
 */
export class StartUpGate {
	private readonly holds = new Set<symbol>()
	private waiting: (() => void)[] = []

	/**
	 * Close the gate until the returned function is called or `ceilingMs` has
	 * passed; calling it again does nothing.
	 */
	public hold(ceilingMs: number): () => void {
		const key = Symbol('start-up hold')
		this.holds.add(key)
		const timer = setTimeout(() => release(), ceilingMs)
		const release = () => {
			clearTimeout(timer)
			if (!this.holds.delete(key) || this.holds.size > 0) return
			const waiting = this.waiting
			this.waiting = []
			for (const resume of waiting) resume()
		}
		return release
	}

	/** Resolves once no screen holds the gate; at once when none does. */
	public whenOpen(): Promise<void> {
		if (this.holds.size === 0) return Promise.resolve()
		return new Promise((resolve) => this.waiting.push(resolve))
	}
}
