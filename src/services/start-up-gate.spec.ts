import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('is open while nothing holds it', async () => {
		expect(await isOpen(new StartUpGate())).toBe(true)
	})

	it('stays closed until every hold is released', async () => {
		const gate = new StartUpGate()
		const first = gate.hold(60_000)
		const second = gate.hold(60_000)

		first()
		expect(await isOpen(gate)).toBe(false)
		second()
		expect(await isOpen(gate)).toBe(true)
	})

	it('wakes everyone waiting, and each only once', async () => {
		const gate = new StartUpGate()
		const release = gate.hold(60_000)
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
		const first = gate.hold(60_000)
		gate.hold(60_000)

		first()
		first()

		expect(await isOpen(gate)).toBe(false)
	})

	it('opens by itself once a hold passes its ceiling', async () => {
		const gate = new StartUpGate()
		gate.hold(5000)

		expect(await isOpen(gate)).toBe(false)
		vi.advanceTimersByTime(5000)
		expect(await isOpen(gate)).toBe(true)
	})
})
