import { DI, observable, resolve } from 'aurelia'

import {
	loadClosedPromptCards,
	type PromptCardKind,
	saveClosedPromptCards,
} from '../adapter/storage/prompt-card-storage'
import { IAuthService } from './auth-service'
import { IPromptCoordinator } from './prompt-coordinator'
import { IPwaInstallService } from './pwa-install-service'

export type { PromptCardKind } from '../adapter/storage/prompt-card-storage'

export const IPromptCardService = DI.createInterface<IPromptCardService>(
	'IPromptCardService',
	(x) => x.singleton(PromptCardService),
)

export interface IPromptCardService extends PromptCardService {}

/**
 * Which prompt card, if any, My Artists shows as the first item of its list (OpenSpec global/prompt-card, "One prompt card at the top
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
	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly prompts = resolve(IPromptCoordinator)

	/** The cards closed and not yet re-armed. Replaced, never mutated, so observers fire. */
	@observable public closed: ReadonlySet<PromptCardKind> =
		loadClosedPromptCards()

	/** Whether the card has been reported as shown on this visit. */
	private reported = false

	/**
	 * The card My Artists shows now, or null. Read it from a getter of the route
	 * (not through a template call) so the binding follows what it reads.
	 */
	public cardFor(): PromptCardKind | null {
		// The home-area prompt asks first, on the screen it was opened for.
		if (this.prompts.isHomeAreaPromptOpen) return null
		const kind = this.wantedKind()
		return kind !== null && !this.closed.has(kind) ? kind : null
	}

	/**
	 * Whether the card now put up is the first of this visit, which is the one
	 * that is reported: the list and the Tier view remove and put back the same
	 * card (OpenSpec "Prompt cards are reported").
	 */
	public claimShown(): boolean {
		if (this.reported) return false
		this.reported = true
		return true
	}

	/** The fan left the screen: the next card it shows is reported again. */
	public endVisit(): void {
		this.reported = false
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

	private wantedKind(): PromptCardKind | null {
		// A guest is asked in any onboarding state.
		if (!this.auth.isAuthenticated) return 'sign_up'
		return this.pwaInstall.isOfferedInstalling ? 'install' : null
	}
}
