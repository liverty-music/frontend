import { bindable, INode, resolve } from 'aurelia'

/**
 * The confirmation before a ticket is listed for official resale: what it
 * sells for, the conditions as a list, and the two choices. The route owns
 * the listing; this reports the choice with `resale-confirm` and
 * `resale-cancel`. Amounts are formatted by the caller.
 */
export class TicketResaleConfirm {
	@bindable public eventTitle = ''
	@bindable public price = ''
	@bindable public fee = ''
	@bindable public refund = ''
	/** When listing closes, as shown to the fan. */
	@bindable public deadline = ''
	/** A listing call is in flight. */
	@bindable public busy = false

	private readonly element = resolve(INode) as HTMLElement

	public send(name: 'resale-confirm' | 'resale-cancel'): void {
		this.element.dispatchEvent(new CustomEvent(name, { bubbles: true }))
	}
}
