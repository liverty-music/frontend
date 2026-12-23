import { I18N } from '@aurelia/i18n'
import { IEventAggregator, ILogger, resolve, watch } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { animationsFinished } from '../../lib/dom/animations-finished'
import { IHomeAreaPromptService } from '../../services/home-area-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IUserStore } from '../../services/user-store'
import type { HomeAreaSelector } from '../home-area-selector/home-area-selector'

/**
 * Asks for the home area where it matters: the tutorial screen lights the HOME
 * column, the words stand on the LED wall and the area selector sits at the
 * bottom. A modal dialog, so focus stays inside; it closes on a chosen area.
 * Rendered once by the app shell.
 */
export class HomeAreaPrompt {
	/** The anchor name `home-spot` gives the element the prompt lights. */
	public readonly anchor = '--home-spot'

	public dialog?: HTMLDialogElement
	public selector: HomeAreaSelector | undefined
	/** The wall is built each time the prompt opens, so its words play again. */
	public isShown = false

	private readonly prompt = resolve(IHomeAreaPromptService)
	private readonly userStore = resolve(IUserStore)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('HomeAreaPrompt')

	/** Counts openings and closings, so a late end of an exit knows it is stale. */
	private generation = 0

	public get currentCode(): string | null {
		return this.userStore.currentHome
	}

	/** Open while a screen asks and shows its spot. */
	private get shouldShow(): boolean {
		return this.prompt.isWanted && this.prompt.spot !== null
	}

	public attached(): void {
		this.sync()
	}

	public detaching(): void {
		if (this.dialog?.open) this.dialog.close()
	}

	@watch((vm: HomeAreaPrompt) => vm.shouldShow)
	public sync(): void {
		const dialog = this.dialog
		if (!dialog) return
		if (this.shouldShow) this.show(dialog)
		else this.hide(dialog)
	}

	private show(dialog: HTMLDialogElement): void {
		if (dialog.open) return
		this.generation++
		this.isShown = true
		this.selector?.reset()
		dialog.showModal()
		// The first area, as before the panel could scroll: a box that scrolls
		// would otherwise take the dialog's first focus.
		dialog.querySelector<HTMLElement>('home-area-selector button')?.focus()
		this.analytics.capture(Events.HomeAreaPromptShown, {
			surface: 'timetable',
			is_onboarding: this.onboarding.isOnboarding,
		})
	}

	private hide(dialog: HTMLDialogElement): void {
		if (!dialog.open) {
			this.prompt.closed()
			return
		}
		const generation = ++this.generation
		dialog.close()
		// The celebration waits for the prompt to be off the screen, its exit
		// included.
		void animationsFinished(dialog, { subtree: true }).then(() => {
			if (generation !== this.generation) return
			this.isShown = false
			this.prompt.closed()
		})
	}

	/**
	 * Save the choice: on the account for a signed-in fan, on the device for a
	 * guest. A failed save says so and rejects, so the prompt stays on it.
	 */
	public async choose(code: string): Promise<void> {
		try {
			await this.userStore.saveHome(code)
		} catch (err) {
			this.logger.error('Failed to save the home area', { error: err })
			this.ea.publish(
				new Snack(this.i18n.tr('homeAreaSelector.saveFailed'), 'error'),
			)
			throw err
		}
		this.analytics.capture(Events.HomeAreaChosen, {
			surface: 'timetable',
			is_onboarding: this.onboarding.isOnboarding,
		})
	}

	/** Escape does nothing: the screen needs an area. */
	public onCancel(event: Event): void {
		event.preventDefault()
	}

	/**
	 * A browser may close a modal dialog on a second Escape whatever `cancel`
	 * says (Safari has no `closedby`): open it again while the screen still
	 * needs the answer.
	 */
	public onClose(): void {
		if (this.shouldShow && this.dialog && !this.dialog.open) {
			this.dialog.showModal()
		}
	}
}
