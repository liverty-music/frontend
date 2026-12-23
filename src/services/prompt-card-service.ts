import { DI, observable, resolve } from 'aurelia'

import {
	loadClosedPromptCards,
	type PromptCardKind,
	saveClosedPromptCards,
} from '../adapter/storage/prompt-card-storage'
import { IAuthService } from './auth-service'
import { IOnboardingService } from './onboarding-service'
import { IPromptCoordinator } from './prompt-coordinator'
import { IPwaInstallService } from './pwa-install-service'

export type { PromptCardKind } from '../adapter/storage/prompt-card-storage'

/** The screens that list a prompt card as their first item. */
export type PromptCardScreen = 'timetable' | 'my_artists'

export const IPromptCardService = DI.createInterface<IPromptCardService>(
	'IPromptCardService',
	(x) => x.singleton(PromptCardService),
)

export interface IPromptCardService extends PromptCardService {}

/**
 * Which prompt card, if any, the Timetable and My Artists show as the first
 * item of their list (OpenSpec global/prompt-card, "One prompt card at the top
 * of the list"). A guest is asked to sign up; a signed-in fan who is offered
 * installing is asked to add the app to the home screen; anyone else is asked
 * nothing.
 *
 * A closed card stays closed, kept through `src/adapter/storage/`, until the
 * fan next follows an artist or changes a hype level ({@link rearm}). Signing
 * up and installing need no bookkeeping here: the card's condition stops
 * holding.
 */
export class PromptCardService {
	private readonly auth = resolve(IAuthService)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly prompts = resolve(IPromptCoordinator)

	/** The cards closed and not yet re-armed. Replaced, never mutated, so observers fire. */
	@observable public closed: ReadonlySet<PromptCardKind> =
		loadClosedPromptCards()

	/** The screens whose card has been reported as shown on this visit. */
	private readonly reported = new Set<PromptCardScreen>()

	/**
	 * The card `screen` shows now, or null. Read it from a getter of the route
	 * (not through a template call) so the binding follows what it reads.
	 */
	public cardFor(screen: PromptCardScreen): PromptCardKind | null {
		// The home-area prompt asks first, on the screen it was opened for.
		if (this.prompts.isHomeAreaPromptOpen) return null
		// The post-signup sheet has its own install step: asked once, not twice.
		if (this.prompts.isPostSignupSurfaceOpen) return null
		const kind = this.wantedKind(screen)
		return kind !== null && !this.closed.has(kind) ? kind : null
	}

	/**
	 * Whether the card `screen` now puts up is the first of this visit, which
	 * is the one that is reported: the list and the Tier view remove and put
	 * back the same card (OpenSpec "Prompt cards are reported").
	 */
	public claimShown(screen: PromptCardScreen): boolean {
		if (this.reported.has(screen)) return false
		this.reported.add(screen)
		return true
	}

	/** The fan left `screen`: the next card it shows is reported again. */
	public endVisit(screen: PromptCardScreen): void {
		this.reported.delete(screen)
	}

	/** The fan closed `kind`: keep it closed until {@link rearm}. */
	public close(kind: PromptCardKind): void {
		if (this.closed.has(kind)) return
		this.closed = new Set([...this.closed, kind])
		saveClosedPromptCards(this.closed)
	}

	/** The fan followed an artist or changed a hype level: closed cards come back. */
	public rearm(): void {
		if (this.closed.size === 0) return
		this.closed = new Set()
		saveClosedPromptCards(this.closed)
	}

	private wantedKind(screen: PromptCardScreen): PromptCardKind | null {
		if (!this.auth.isAuthenticated) {
			// A guest is asked on My Artists in any onboarding state, and on the
			// Timetable once onboarding is completed.
			return screen === 'my_artists' || this.onboarding.isCompleted
				? 'sign_up'
				: null
		}
		return this.pwaInstall.isOfferedInstalling ? 'install' : null
	}
}
