import { I18N } from '@aurelia/i18n'
import { bindable, INode, resolve } from 'aurelia'

import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import {
	IPromptCardService,
	type PromptCardKind,
	type PromptCardScreen,
} from '../../services/prompt-card-service'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { currentLanguage } from '../../util/change-locale'

/** The sign-up sources the card keeps (OpenSpec "The prompt card's action"). */
const SIGN_UP_SOURCE = {
	timetable: 'timetable_prompt',
	my_artists: 'my_artists_prompt',
} as const

/**
 * The one card a list opens with (OpenSpec global/prompt-card): it asks a
 * guest to sign up or a signed-in fan to add the app to the home screen. The
 * route decides when it is shown, from `IPromptCardService`, and removes it by
 * a binding; the card runs its own exit in `detaching`.
 */
export class PromptCard {
	/** Which card: `sign_up` or `install`. */
	@bindable public kind: PromptCardKind = 'sign_up'
	/** The screen it sits on; the events and the sign-up source name it. */
	@bindable public screen: PromptCardScreen = 'timetable'

	private readonly host = resolve(INode) as HTMLElement
	private readonly cards = resolve(IPromptCardService)
	private readonly auth = resolve(IAuthService)
	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly errorBoundary = resolve(IErrorBoundaryService)
	private readonly i18n = resolve(I18N)

	/** The translations of this card, by kind and device. */
	public get textKey(): string {
		if (this.kind === 'sign_up') return 'promptCard.signUp'
		return this.pwaInstall.isIos
			? 'promptCard.installIos'
			: 'promptCard.installOther'
	}

	/**
	 * `if.bind` reuses the view when the card comes back (the list after the
	 * Tier view): before it is in the page, undo what the exit left on it.
	 */
	public attaching(): void {
		this.host.inert = false
		delete this.host.dataset.leaving
	}

	/** One shown event for each visit to the screen. */
	public attached(): void {
		if (!this.cards.claimShown(this.screen)) return
		this.analytics.capture(Events.PromptCardShown, {
			kind: this.kind,
			screen: this.screen,
		})
	}

	/**
	 * Plays the exit: the card fades and moves up while the space it held
	 * closes (prompt-card.css). Aurelia removes the DOM once the returned
	 * promise settles (docs.aurelia.io developer-guides/animation/animation,
	 * "Return animation promises from attaching and detaching"). Its controls
	 * stop taking focus and presses at once.
	 */
	public detaching(): Promise<void> {
		this.host.inert = true
		this.host.dataset.leaving = ''
		// The exit transitions start with the style change above; reading the
		// animations flushes it.
		const animations = this.host.getAnimations?.({ subtree: true }) ?? []
		return Promise.all(animations.map((a) => a.finished.catch(() => {}))).then(
			() => {},
		)
	}

	public onAction(): void | Promise<void> {
		if (this.kind === 'install') {
			return this.pwaInstall.startInstall('prompt_card')
		}
		this.errorBoundary.addBreadcrumb('action', 'start_sign_up')
		this.auth.signUp({
			uiLocales: currentLanguage(this.i18n),
			source: SIGN_UP_SOURCE[this.screen],
		})
	}

	public onClose(): void {
		this.analytics.capture(Events.PromptCardDismissed, {
			kind: this.kind,
			screen: this.screen,
		})
		this.cards.close(this.kind)
	}
}
