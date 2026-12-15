import { I18N } from '@aurelia/i18n'
import { IEventAggregator, ILogger, resolve, watch } from 'aurelia'
import { Snack } from '../../../shared/ui/snack-bar/snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import {
	type HomeSpotKind,
	IHomeAreaPromptService,
} from '../../services/home-area-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IUserStore } from '../../services/user-store'
import type { HomeAreaSelector } from '../home-area-selector/home-area-selector'
import { animationsFinished } from '../../lib/dom/animations-finished'

/** The line beside each spot. */
const LINE_KEYS: Record<HomeSpotKind, string> = {
	column: 'homeAreaPrompt.timetable',
	row: 'homeAreaPrompt.tierRow',
	dot: 'homeAreaPrompt.homeDot',
}

/**
 * Asks for the home area where it matters: the screen dims except the spot the
 * home gives a meaning to, with a line and the area selector beside it. A modal
 * dialog, so focus stays inside; it closes on a chosen area, or on 「あとで」
 * for a guest after onboarding. Rendered once by the app shell.
 */
export class HomeAreaPrompt {
	public dialog?: HTMLDialogElement
	public selector: HomeAreaSelector | undefined
	public spot: HomeSpotKind = 'column'

	private readonly prompt = resolve(IHomeAreaPromptService)
	private readonly userStore = resolve(IUserStore)
	private readonly auth = resolve(IAuthService)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('HomeAreaPrompt')

	/** Counts openings and closings, so a late end of an exit knows it is stale. */
	private generation = 0

	public lineKey = LINE_KEYS.column

	public get currentCode(): string | null {
		return this.userStore.currentHome
	}

	/** A guest who finished onboarding may answer another time. */
	public get canDefer(): boolean {
		return !this.auth.isAuthenticated && !this.onboarding.isOnboarding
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

	/** The spot changed under an open prompt (another view of the screen). */
	@watch((vm: HomeAreaPrompt) => vm.prompt.spot?.kind)
	public spotChanged(): void {
		const kind = this.prompt.spot?.kind
		if (!kind) return
		this.spot = kind
		this.lineKey = LINE_KEYS[kind]
	}

	private show(dialog: HTMLDialogElement): void {
		if (dialog.open) return
		this.generation++
		this.spotChanged()
		this.selector?.reset()
		dialog.showModal()
		// The first area, as before the panel could scroll: a box that scrolls
		// would otherwise take the dialog's first focus.
		dialog.querySelector<HTMLElement>('home-area-selector button')?.focus()
		this.analytics.capture(Events.HomeAreaPromptShown, {
			surface: this.surfaceProp,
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
			if (generation === this.generation) this.prompt.closed()
		})
	}

	private get surfaceProp(): 'timetable' | 'my_artists' {
		return this.prompt.surface === 'timetable' ? 'timetable' : 'my_artists'
	}

	/**
	 * Save the choice: on the account for a signed-in fan, on the device for a
	 * guest. A failed save says so and rejects, so the prompt stays on it.
	 */
	public async choose(code: string): Promise<void> {
		const surface = this.surfaceProp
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
			surface,
			is_onboarding: this.onboarding.isOnboarding,
		})
	}

	public later(): void {
		this.prompt.later()
	}

	/** Escape: 「あとで」 where it is offered, otherwise nothing. */
	public onCancel(event: Event): void {
		event.preventDefault()
		if (this.canDefer) this.later()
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
