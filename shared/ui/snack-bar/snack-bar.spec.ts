import { beforeEach, describe, expect, it, vi } from 'vitest'

const fakeSubscription = { dispose: vi.fn() }
let subscribeHandler: ((e: unknown) => void) | undefined
const fakeEa = {
	subscribe: vi.fn((_channel: unknown, handler: (e: unknown) => void) => {
		subscribeHandler = handler
		return fakeSubscription
	}),
	publish: vi.fn(),
}

/** What was published before the bar attached. */
const kept: unknown[] = []
const fakeEarlySnacks = { take: vi.fn(() => kept.splice(0)) }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((key: unknown) =>
			key === actual.IEventAggregator ? fakeEa : fakeEarlySnacks,
		),
	}
})

import { Snack, type SnackOptions } from './snack'
import { SnackBar } from './snack-bar'
import type { SnackLeavingDetail } from './snack-item'

const SPEC = 'components/infrastructure/fan/web/global/snack-bar'

describe('SnackBar', () => {
	let sut: SnackBar

	/** Publish a snack as a sender does, through the event aggregator. */
	function publish(message: string, options?: SnackOptions): Snack {
		const snack = new Snack(message, 'info', options)
		subscribeHandler?.(snack)
		return snack
	}

	/** Ends of the exit motions started and not yet ended, oldest first. */
	let exits: Array<() => void>
	/** Whether a shown snack's item is attached, and so plays an exit. */
	let attached: boolean

	/**
	 * Stands in for `repeat.for` and `<snack-item>`: when the shown snack goes
	 * from `snacks`, its item is detached at once and reports with
	 * `snack-leaving` that its exit motion has started.
	 */
	function renderItems(bar: SnackBar): void {
		let snacks: Snack[] = []
		Object.defineProperty(bar, 'snacks', {
			get: () => snacks,
			set: (next: Snack[]) => {
				const removed = snacks.length > 0 && next[0] !== snacks[0]
				snacks = next
				if (!removed || !attached) return
				const done = new Promise<void>((resolve) => exits.push(resolve))
				bar.onLeaving(
					new CustomEvent<SnackLeavingDetail>('snack-leaving', {
						detail: { done },
					}),
				)
			},
		})
	}

	/** The oldest running exit motion ends. */
	async function exit(): Promise<void> {
		exits.shift()?.()
		await flush()
	}

	/** Lets promise continuations and the task after them run. */
	async function flush(): Promise<void> {
		for (let i = 0; i < 2; i++) {
			await new Promise((resolve) => setTimeout(resolve, 0))
		}
	}

	/** The messages in the order they are shown, each after the last exits. */
	async function showOrder(): Promise<string[]> {
		const order: string[] = []
		while (sut.shown) {
			order.push(sut.shown.message)
			sut.shown.handle?.dismiss()
			await exit()
		}
		return order
	}

	beforeEach(() => {
		subscribeHandler = undefined
		exits = []
		attached = true
		vi.clearAllMocks()
		sut = new SnackBar()
		renderItems(sut)
		sut.attaching()
	})

	describe('lifecycle', () => {
		it('subscribes to Snack events while attached', () => {
			expect(fakeEa.subscribe).toHaveBeenCalledWith(Snack, expect.any(Function))
			sut.detaching()
			expect(fakeSubscription.dispose).toHaveBeenCalledOnce()
		})
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "A message is shown"
	it('shows a published snack at once when none is shown', () => {
		const snack = publish('Hello')

		expect(sut.snacks).toEqual([snack])
	})

	describe('one at a time', () => {
		it(`@spec ${SPEC} "A second snack waits"`, async () => {
			publish('first')
			publish('second')

			// Only the first is shown; the second waits.
			expect(sut.snacks.map((s) => s.message)).toEqual(['first'])
			sut.shown?.handle?.dismiss()
			// Dismissed, it is no longer shown; its item plays the exit motion,
			// and the second waits until that has ended.
			expect(sut.snacks).toEqual([])
			await flush()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(sut.snacks.map((s) => s.message)).toEqual(['second'])
		})

		it('shows the next snack only in the task after the exit has ended', async () => {
			publish('first')
			publish('second')
			sut.shown?.handle?.dismiss()

			// Aurelia removes the row in the microtasks after the motion ends;
			// a change among them would make rc.2's repeat fail.
			exits.shift()?.()
			for (let i = 0; i < 20; i++) await Promise.resolve()
			expect(sut.snacks).toEqual([])
			await flush()
			expect(sut.shown?.message).toBe('second')
		})

		it('shows a snack published during an exit only after it', async () => {
			publish('first')
			sut.shown?.handle?.dismiss()
			publish('second')

			await flush()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(sut.snacks.map((s) => s.message)).toEqual(['second'])
		})

		it(`@spec ${SPEC} "Waiting snacks keep their order"`, async () => {
			publish('one')
			publish('two')
			publish('three')

			expect(await showOrder()).toEqual(['one', 'two', 'three'])
		})

		it('never shows two snacks, however many are published', async () => {
			for (const m of ['1', '2', '3', '4', '5']) publish(m)

			expect(sut.snacks).toHaveLength(1)
			expect(await showOrder()).toEqual(['1', '2', '3', '4', '5'])
		})

		it(`@spec ${SPEC} "An undo window is kept"`, async () => {
			const commit = vi.fn()
			publish('YOASOBIのフォローを解除しました', {
				onDismiss: commit,
				action: { label: '元に戻す', callback: () => {} },
			})
			publish('Vaundy: Home', { replaceKey: 'hype:vaundy' })

			// The undo snack stays, with its action, until its own time ends.
			expect(sut.shown?.message).toBe('YOASOBIのフォローを解除しました')
			expect(sut.shown?.durationMs).toBe(10_000)
			expect(commit).not.toHaveBeenCalled()
			expect(await showOrder()).toEqual([
				'YOASOBIのフォローを解除しました',
				'Vaundy: Home',
			])
			expect(commit).toHaveBeenCalledOnce()
		})
	})

	describe('replaceKey', () => {
		it(`@spec ${SPEC} "Replacing an earlier snack"`, async () => {
			publish('artist-1 first', { replaceKey: 'hype:artist-1' })
			publish('other')
			publish('artist-1 second', { replaceKey: 'hype:artist-1' })

			// The shown one is dismissed, and the new one comes next, after
			// the exit.
			expect(sut.snacks).toEqual([])
			await flush()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(await showOrder()).toEqual(['artist-1 second', 'other'])
		})

		it('replaces the successor of a shown snack that is still leaving', async () => {
			publish('artist-1 first', { replaceKey: 'hype:artist-1' })
			publish('artist-1 second', { replaceKey: 'hype:artist-1' })
			// The first is still playing its exit when a third arrives.
			publish('artist-1 third', { replaceKey: 'hype:artist-1' })
			await exit()

			expect(await showOrder()).toEqual(['artist-1 third'])
		})

		it('replaces a waiting snack where it waits', async () => {
			const dropped = vi.fn()
			publish('shown')
			publish('artist-1 first', {
				replaceKey: 'hype:artist-1',
				onDismiss: dropped,
			})
			publish('other')
			publish('artist-1 second', { replaceKey: 'hype:artist-1' })

			expect(dropped).toHaveBeenCalledOnce()
			expect(await showOrder()).toEqual(['shown', 'artist-1 second', 'other'])
		})
	})

	describe('handle', () => {
		// @spec components/infrastructure/fan/web/global/snack-bar "Closed by the screen that sent it"
		it('stops showing a shown snack and calls onDismiss once', () => {
			const onDismiss = vi.fn()
			const snack = publish('Saved', { onDismiss })

			snack.handle?.dismiss()
			snack.handle?.dismiss()

			expect(sut.snacks).toEqual([])
			expect(exits).toHaveLength(1)
			expect(onDismiss).toHaveBeenCalledOnce()
		})

		it(`@spec ${SPEC} "Dismissing a waiting snack"`, async () => {
			const onDismiss = vi.fn()
			publish('shown')
			const waiting = publish('waiting', { onDismiss })

			waiting.handle?.dismiss()
			waiting.handle?.dismiss()

			expect(onDismiss).toHaveBeenCalledOnce()
			expect(await showOrder()).toEqual(['shown'])
		})

		it('goes on with the queue when a snack is removed before its item attached', async () => {
			attached = false
			publish('first')
			publish('second')
			sut.shown?.handle?.dismiss()

			expect(sut.snacks).toEqual([])
			await flush()
			expect(sut.shown?.message).toBe('second')
		})

		it('keeps waiting for the latest exit only', async () => {
			publish('first')
			sut.shown?.handle?.dismiss()
			// A later exit replaces the one waited for: the earlier one ending
			// does not let the next snack in while the later still plays.
			const older = exits[0]
			exits.length = 0
			const done = new Promise<void>((resolve) => exits.push(resolve))
			sut.onLeaving(
				new CustomEvent<SnackLeavingDetail>('snack-leaving', {
					detail: { done },
				}),
			)
			publish('second')
			older?.()
			await flush()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(sut.shown?.message).toBe('second')
		})
	})

	describe('a snack that stays until the fan acts', () => {
		const update = () =>
			publish('新しいバージョンがあります', {
				duration: Number.POSITIVE_INFINITY,
				action: { label: '更新', callback: () => {} },
			})

		it(`@spec ${SPEC} "The update snack gives way"`, async () => {
			const applied = vi.fn()
			const snack = new Snack('新しいバージョンがあります', 'info', {
				duration: Number.POSITIVE_INFINITY,
				onDismiss: applied,
				action: { label: '更新', callback: () => {} },
			})
			subscribeHandler?.(snack)
			publish('BAND 1をフォローしました')

			// It leaves without being dismissed; the other waits for its exit.
			expect(sut.snacks).toEqual([])
			await flush()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(sut.shown?.message).toBe('BAND 1をフォローしました')
			sut.shown?.handle?.dismiss()
			await exit()
			// Back once nothing else is shown or waiting, never applied or lost.
			expect(sut.shown).toBe(snack)
			expect(applied).not.toHaveBeenCalled()
		})

		it('waits behind every snack published while it is aside', async () => {
			update()
			publish('one')
			await exit()
			publish('two')

			expect(await showOrder()).toEqual([
				'one',
				'two',
				'新しいバージョンがあります',
			])
		})

		it('waits aside, without appearing, when it reaches the head with others behind it', async () => {
			publish('shown')
			update()
			publish('behind')
			sut.shown?.handle?.dismiss()
			await exit()

			// Never shown between the two: it is aside until the wait is empty.
			expect(sut.shown?.message).toBe('behind')
			expect(await showOrder()).toEqual([
				'behind',
				'新しいバージョンがあります',
			])
		})

		it(`@spec ${SPEC} "Two snacks that stay"`, async () => {
			update()
			publish('ログインの期限が切れました', {
				duration: Number.POSITIVE_INFINITY,
			})
			publish('フォローできませんでした')
			await exit()

			expect(await showOrder()).toEqual([
				'フォローできませんでした',
				'ログインの期限が切れました',
				'新しいバージョンがあります',
			])
		})

		it('does not come back once dismissed while aside', async () => {
			const snack = update()
			publish('one')
			snack.handle?.dismiss()
			await exit()

			expect(await showOrder()).toEqual(['one'])
		})
	})

	describe('replace mode (the organizer console)', () => {
		it('dismisses the shown and every waiting snack; the newest is next', async () => {
			sut.replace = true
			const onDismiss = vi.fn()
			publish('saved', { onDismiss })
			const waiting = vi.fn()
			publish('copied', { onDismiss: waiting })
			publish('deleted')

			expect(onDismiss).toHaveBeenCalledOnce()
			expect(waiting).toHaveBeenCalledOnce()
			expect(sut.snacks).toEqual([])
			await exit()
			expect(await showOrder()).toEqual(['deleted'])
		})
	})
})
