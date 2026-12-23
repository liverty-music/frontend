import { DI, type IDisposable, IEventAggregator, resolve } from 'aurelia'

import { Snack } from './snack'

export const IEarlySnacks = DI.createInterface<IEarlySnacks>(
	'IEarlySnacks',
	(x) => x.singleton(EarlySnacks),
)

export interface IEarlySnacks extends EarlySnacks {}

/**
 * Keeps the snacks published before the snack bar listens. Work that runs while
 * the app boots (the merge of a guest's follows) publishes before any screen is
 * attached, and the event aggregator does not replay, so the message would be
 * lost. An app that publishes at boot constructs this at boot
 * (`AppTask.creating`); the snack bar takes what was kept once it attaches.
 */
export class EarlySnacks {
	private kept: Snack[] = []
	private subscription: IDisposable | null

	constructor() {
		this.subscription = resolve(IEventAggregator).subscribe(Snack, (snack) =>
			this.kept.push(snack),
		)
	}

	/** The snacks kept, oldest first. Nothing is kept after this. */
	public take(): Snack[] {
		this.subscription?.dispose()
		this.subscription = null
		return this.kept.splice(0)
	}
}
