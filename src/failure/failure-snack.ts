import { I18N } from '@aurelia/i18n'
import { DI, IEventAggregator, resolve } from 'aurelia'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { type ActionFailure, actionFailure } from './action-failure'

export interface FailureSnackOptions {
	/** Values for the first line. */
	readonly params?: Readonly<Record<string, unknown>>
	/** `SnackOptions.replaceKey`. */
	readonly replaceKey?: string
}

export interface IFailureSnack extends FailureSnack {}
export const IFailureSnack = DI.createInterface<IFailureSnack>(
	'IFailureSnack',
	(x) => x.singleton(FailureSnack),
)

/**
 * The one place of the fan app that tells a failed action in a snack
 * (`failure-snack.spec.ts` finds any other). An action whose button is in an
 * open sheet or form is told beside that button instead, by `<failure-note>`.
 */
export class FailureSnack {
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)

	/** `what`: the catalog key of what could not be done; `err`: what was thrown. */
	public show(
		what: string,
		err?: unknown,
		options: FailureSnackOptions = {},
	): void {
		this.tell(actionFailure(what, err, options.params), options.replaceKey)
	}

	/**
	 * The failure of an action in a sheet or form, for its `<failure-note>`.
	 * When the fan has left it meanwhile (`open` is false), nobody would read
	 * the note: it is told in a snack, and there is nothing to show beside the
	 * button.
	 */
	public beside(open: boolean, failure: ActionFailure): ActionFailure | null {
		if (open) return failure
		this.tell(failure)
		return null
	}

	public tell(failure: ActionFailure, replaceKey?: string): void {
		this.ea.publish(
			new Snack(this.i18n.tr(failure.what, failure.params), 'error', {
				detail: failure.reason ? this.i18n.tr(failure.reason) : undefined,
				replaceKey,
			}),
		)
	}
}
