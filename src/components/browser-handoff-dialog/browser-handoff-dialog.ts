import { I18N } from '@aurelia/i18n'
import { IEventAggregator, ILogger, resolve, watch } from 'aurelia'
import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IBrowserHandoffService } from '../../services/browser-handoff-service'

/**
 * The dialog of {@link IBrowserHandoffService}: a native modal `<dialog>`,
 * hosted once by the app shell. Escape closes it as "continue here".
 */
export class BrowserHandoffDialog {
	private readonly handoff = resolve(IBrowserHandoffService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('BrowserHandoffDialog')

	/** Bound via `ref`. */
	public dialog?: HTMLDialogElement

	public get showsSteps(): boolean {
		return this.handoff.request?.step === 'steps'
	}

	/** The translation key of the steps, by platform. */
	public get stepsKey(): string {
		return this.handoff.request?.browser.platform === 'android'
			? 'browserHandoff.stepsAndroid'
			: 'browserHandoff.stepsIos'
	}

	/** The address the guest is on, shown with the steps. */
	public get address(): string {
		return this.handoff.request ? window.location.href : ''
	}

	public attached(): void {
		this.sync()
	}

	@watch((vm: BrowserHandoffDialog) => vm.isOpen)
	public sync(): void {
		const dialog = this.dialog
		if (!dialog || dialog.open === this.isOpen) return
		if (this.isOpen) {
			dialog.showModal()
		} else {
			dialog.close()
		}
	}

	public get isOpen(): boolean {
		return this.handoff.request !== null
	}

	public openInBrowser(): void {
		this.handoff.openInBrowser()
	}

	public continueHere(): void {
		this.handoff.continueHere()
	}

	/** Escape (and Android's back) closes a modal dialog natively. */
	public onClose(): void {
		this.handoff.continueHere()
	}

	/** A bottom sheet under the dialog must not also act on Escape or Tab. */
	public onKeydown(event: KeyboardEvent): boolean {
		if (event.key === 'Escape' || event.key === 'Tab') {
			event.stopPropagation()
		}
		return true
	}

	public async copyAddress(): Promise<void> {
		try {
			await navigator.clipboard.writeText(window.location.href)
			this.ea.publish(new Snack(this.i18n.tr('browserHandoff.copied')))
		} catch (err) {
			this.logger.warn('Copying the address failed', { error: err })
			this.ea.publish(new Snack(this.i18n.tr('browserHandoff.copyFailed')))
		}
	}
}
