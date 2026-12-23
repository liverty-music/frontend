import { bindable, BindingMode, INode, resolve } from 'aurelia'

/** A message the route shows under a step: an i18n key and its parameters. */
export interface EntryFormMessage {
	readonly key: string
	readonly params?: Record<string, unknown>
}

/**
 * The two steps a fan fills in before paying for an entry, shared by the
 * lottery and the resale entry pages (they differ only in their copy and in
 * what the next step is): choosing how many tickets, then the name and the
 * phone number that go on them. The page keeps the values and the rules; this
 * element draws the step it is asked for and tells the page when the fan goes
 * on (`entry-continue`) or back (`entry-back`), as DOM events.
 *
 * It is used as `<section as-element="entry-form" ...>`, so the page names
 * the section's test id and decides when the step shows (`if.bind`).
 */
export class EntryForm {
	@bindable public step: 'count' | 'personal-details' = 'count'
	/** The page's i18n namespace, such as `newLotteryEntry`. */
	@bindable public i18nNs = ''
	/** The prefix of every test id inside, such as `lottery-entry`. */
	@bindable public testId = ''
	@bindable({ mode: BindingMode.twoWay }) public ticketCount = 1
	@bindable public countOptions: readonly number[] = []
	/** The total, formatted by the page (thousands separators). */
	@bindable public totalLabel = ''
	@bindable({ mode: BindingMode.twoWay }) public fullName = ''
	@bindable({ mode: BindingMode.twoWay }) public phoneNumber = ''
	@bindable public isPhoneInvalid = false
	/** Whether the name and the phone number may be sent on. */
	@bindable public isValid = false
	@bindable public message: EntryFormMessage | null = null
	@bindable public busy = false

	private readonly host = resolve(INode) as HTMLElement

	public proceed(): void {
		this.dispatch('entry-continue')
	}

	public back(): void {
		this.dispatch('entry-back')
	}

	private dispatch(name: string): void {
		this.host.dispatchEvent(new CustomEvent(name, { bubbles: true }))
	}
}
