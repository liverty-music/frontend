import { bindable } from 'aurelia'

import type { ActionFailure } from '../../failure/action-failure'

/**
 * Tells a failed action beside the button that was pressed, in an open sheet
 * or form: what could not be done, and why. Announced when it appears.
 */
export class FailureNote {
	@bindable public failure: ActionFailure | null = null
}
