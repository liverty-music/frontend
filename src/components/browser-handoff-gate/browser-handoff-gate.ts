import { ILogger, resolve, watch } from 'aurelia'

import { IBrowserHandoffService } from '../../services/browser-handoff-service'

/**
 * The entrance screen of {@link IBrowserHandoffService}: a live ticket that
 * leads to the usual browser, hosted once by the app shell. A manual popover,
 * so neither Escape nor the back gesture dismisses it.
 */
export class BrowserHandoffGate {
	private readonly handoff = resolve(IBrowserHandoffService)
	private readonly logger = resolve(ILogger).scopeTo('BrowserHandoffGate')

	/** Bound via `ref`. */
	public screen?: HTMLElement

	public copy: 'idle' | 'copied' | 'failed' = 'idle'

	public get gate() {
		return this.handoff.gate
	}

	/** The menu button of the in-app browser, as its platform draws it. */
	public get menuGlyph(): string {
		return this.gate?.browser.platform === 'ios' ? '…' : '⋮'
	}

	/** The browser most visitors have on this platform. */
	public get usualBrowser(): string {
		return this.gate?.browser.platform === 'ios' ? 'Safari' : 'Chrome'
	}

	public attached(): void {
		this.show()
	}

	@watch((vm: BrowserHandoffGate) => vm.handoff.gate)
	public show(): void {
		if (this.gate && !this.screen?.matches(':popover-open')) {
			this.screen?.showPopover()
		}
	}

	public openInBrowser(): void {
		this.handoff.openInBrowser()
	}

	public async copyAddress(): Promise<void> {
		const address = this.gate?.address
		if (!address) return
		this.handoff.recordCopy()
		try {
			await navigator.clipboard.writeText(address)
			this.copy = 'copied'
		} catch (err) {
			this.logger.warn('Copying the address failed', { error: err })
			this.copy = 'failed'
		}
	}
}
