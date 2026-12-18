import { describe, expect, it } from 'vitest'
import { StartUpGate } from './start-up-gate'

/** Whether `whenOpen()` has resolved after the microtasks already queued. */
async function isOpen(gate: StartUpGate): Promise<boolean> {
	let open = false
	void gate.whenOpen().then(() => {
		open = true
	})
	await Promise.resolve()
	return open
}

describe('StartUpGate', () => {
	it('is open while nothing holds it', async () => {
		expect(await isOpen(new StartUpGate())).toBe(true)
	})

	it('stays closed until every hold is released', async () => {
		const gate = new StartUpGate()
		const first = gate.hold()
		const second = gate.hold()

		first()
		expect(await isOpen(gate)).toBe(false)
		second()
		expect(await isOpen(gate)).toBe(true)
	})

	it('wakes everyone waiting, and each only once', async () => {
		const gate = new StartUpGate()
		const release = gate.hold()
		let woken = 0
		void gate.whenOpen().then(() => woken++)
		void gate.whenOpen().then(() => woken++)

		release()
		release()
		await Promise.resolve()

		expect(woken).toBe(2)
	})

	it('treats a repeated release as nothing, not as releasing another hold', async () => {
		const gate = new StartUpGate()
		const first = gate.hold()
		gate.hold()

		first()
		first()

		expect(await isOpen(gate)).toBe(false)
	})
})
