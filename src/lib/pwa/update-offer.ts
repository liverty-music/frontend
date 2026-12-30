import type { I18N } from '@aurelia/i18n'
import type { IEventAggregator } from 'aurelia'

import { Snack, type SnackHandle } from '../../../shared/ui/snack-bar/snack'

/**
 * The offer of a new version of the app: a snack that stays until the fan acts.
 * A later offer takes the place of the earlier one, so one is shown at most.
 */
export function createUpdateOffer(
	apply: () => unknown,
): (ea: IEventAggregator, i18n: I18N) => void {
	let shown: SnackHandle | null = null
	return (ea, i18n) => {
		shown?.dismiss()
		const snack = new Snack(i18n.tr('pwa.updateAvailable'), 'info', {
			duration: Number.POSITIVE_INFINITY,
			icon: null,
			attention: true,
			action: { label: i18n.tr('pwa.updateAction'), callback: () => apply() },
		})
		ea.publish(snack)
		shown = snack.handle
	}
}
