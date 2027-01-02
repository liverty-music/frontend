import { bindable, type IDisposable, IEventAggregator, resolve } from 'aurelia'

import { IEarlySnacks } from './early-snacks'
import { Snack } from './snack'
import type { SnackLeavingDetail } from './snack-item'

/**
 * Shows `Snack` events published on the IEventAggregator at the bottom of the
 * window, one at a time, as Material 3 says ("Only one snackbar may be
 * displayed at a time"). Shared by the fan app and the organizer console.
 *
 * A snack published while another is shown waits, and waiting snacks appear
 * in the order they were published, each after the one before it has finished
 * its exit motion. A snack with the `replaceKey` of a shown snack dismisses it
 * and appears next; one with the key of a waiting snack takes its place in the
 * wait. A snack that stays until the person acts (`duration: Infinity`, the
 * fan app's offer of an update and its expired sign-in) gives way to any
 * other: it leaves without being dismissed and is shown again once nothing
 * else is shown or waiting.
 *
 * Each snack carries its own duration (`SnackOptions.duration`); without one
 * it follows the Material 3 durations (`Snack.durationMs`). The shown snack's
 * timer, motion and swipe belong to its `<snack-item>`.
 *
 * The bar only decides which snack is shown: dismissing the shown snack, or
 * setting it aside, empties `snacks`, and Aurelia detaches its item, which
 * plays the exit motion in `detaching`. The item reports the exit with
 * `snack-leaving`, and the next snack is shown once that exit has ended.
 * (Aurelia 2.0.0-rc.2's `repeat.for` would otherwise add the next row while
 * the previous one is still leaving.)
 *
 * The message and the action label show as given. An app that publishes
 * catalog keys instead projects `message` and `action` slots, which receive
 * the shown snack (`$host.snack`), and translates them there.
 */
export class SnackBar {
	private readonly ea = resolve(IEventAggregator)
	private readonly earlySnacks = resolve(IEarlySnacks)

	/**
	 * When true, a new snack dismisses the shown one and every waiting one, so
	 * the newest message is the next one shown (the organizer console).
	 */
	@bindable public replace = false

	/**
	 * Accessible name of the close button. A snack has the button only when its
	 * app gives it one, so a button can neither lack a name nor default to one
	 * language.
	 */
	@bindable public closeLabel?: string

	/** Shows the severity icon before the message (the fan app). */
	@bindable public icons = true

	/** The shown snack, as a list of zero or one for the template. */
	public snacks: Snack[] = []

	/** The exit of the snack last removed, until its row has gone. */
	private exiting: Promise<void> | null = null

	/** Snacks waiting to be shown, oldest first. */
	private queue: Snack[] = []
	/**
	 * Snacks that stay until the person acts, set aside for the others; the
	 * last one set aside is the first to come back.
	 */
	private parked: Snack[] = []
	/** Snacks whose dismissal has been handled (`onDismiss` called). */
	private readonly settled = new WeakSet<Snack>()
	private subscription!: IDisposable

	public get shown(): Snack | null {
		return this.snacks[0] ?? null
	}

	public attaching(): void {
		this.subscription = this.ea.subscribe(Snack, (event) => this.publish(event))
		for (const snack of this.earlySnacks.take()) this.publish(snack)
	}

	public detaching(): void {
		this.subscription.dispose()
	}

	/**
	 * A removed snack's item has started its exit motion. The next snack is
	 * shown in the task after the motion ends: once `done` settles, Aurelia
	 * still removes the row's DOM and unbinds it in promise continuations, and
	 * rc.2's `repeat.for` fails (AUR0814) on a change made before they finish.
	 * They are all microtasks, so they have run when the next task starts.
	 */
	public onLeaving(event: CustomEvent<SnackLeavingDetail>): void {
		this.waitForExit(event.detail.done)
	}

	/**
	 * Stops showing the shown snack. Its item reports the exit from
	 * `detaching`, synchronously; an item that was never attached plays no
	 * exit and reports none, and then the next snack only waits for the task
	 * after this one.
	 */
	private hide(): void {
		const before = this.exiting
		this.snacks = []
		if (this.exiting === before) this.waitForExit(Promise.resolve())
	}

	private waitForExit(done: Promise<void>): void {
		const exit = done.then(
			() => new Promise<void>((resolve) => setTimeout(resolve, 0)),
		)
		this.exiting = exit
		void exit.then(() => {
			if (this.exiting !== exit) return
			this.exiting = null
			this.showNext()
		})
	}

	private publish(event: Snack): void {
		event.handle = { dismiss: () => this.dismiss(event) }

		if (this.replace) {
			for (const waiting of this.queue) this.settle(waiting)
			this.queue = [event]
			if (this.shown) this.dismiss(this.shown)
		} else {
			this.enqueue(event)
		}
		this.giveWay()
		this.showNext()
	}

	private enqueue(event: Snack): void {
		const key = event.replaceKey
		if (key === undefined) {
			this.queue.push(event)
			return
		}
		// A waiting snack with the key is replaced where it waits. This comes
		// first: while a replaced shown snack plays its exit, its successor
		// already waits at the head and is the one to replace.
		const waiting = this.queue.findIndex((queued) => queued.replaceKey === key)
		if (waiting !== -1) {
			const replaced = this.queue[waiting]
			this.queue[waiting] = event
			this.settle(replaced)
			return
		}
		if (this.shown?.replaceKey === key) {
			// It takes the shown snack's place: next, before any waiting one.
			this.queue.unshift(event)
			this.dismiss(this.shown)
			return
		}
		this.queue.push(event)
	}

	/**
	 * A shown snack that stays until the person acts leaves for a waiting one,
	 * without being dismissed, and waits to be shown again.
	 */
	private giveWay(): void {
		const shown = this.shown
		if (
			shown === null ||
			this.queue.length === 0 ||
			Number.isFinite(shown.durationMs)
		) {
			return
		}
		this.parked.push(shown)
		this.hide()
	}

	private showNext(): void {
		if (this.shown || this.exiting) return
		let next = this.queue.shift()
		// A snack that stays until the person acts waits aside while others
		// wait behind it, instead of appearing only to give way at once.
		while (next && !Number.isFinite(next.durationMs) && this.queue.length > 0) {
			this.parked.push(next)
			next = this.queue.shift()
		}
		next ??= this.parked.pop()
		if (!next) return
		this.snacks = [next]
	}

	private dismiss(snack: Snack): void {
		if (this.settled.has(snack)) return
		this.settle(snack)
		const waiting = this.queue.indexOf(snack)
		if (waiting !== -1) {
			this.queue.splice(waiting, 1)
			return
		}
		// A parked snack is either waiting aside or still leaving; either way
		// it must not come back.
		const parked = this.parked.indexOf(snack)
		if (parked !== -1) {
			this.parked.splice(parked, 1)
			return
		}
		if (snack === this.shown) this.hide()
	}

	/** Calls a snack's `onDismiss` once, whichever path dismissed it. */
	private settle(snack: Snack): void {
		if (this.settled.has(snack)) return
		this.settled.add(snack)
		snack.options?.onDismiss?.()
	}
}
