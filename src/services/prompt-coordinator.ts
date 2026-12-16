import { DI, observable } from 'aurelia'

export const IPromptCoordinator = DI.createInterface<IPromptCoordinator>(
	'IPromptCoordinator',
	(x) => x.singleton(PromptCoordinator),
)

export interface IPromptCoordinator extends PromptCoordinator {}

export class PromptCoordinator {
	// Reactive signals so passive UI (the guide moments, the launch
	// celebration) steps aside while one of these surfaces is on screen (D7);
	// read by GuideService and the launch celebration. The post-signup sequence
	// is the celebration overlay followed by the PostSignupDialog.
	/** Set by the PostSignupDialog while it is open. */
	@observable public isPostSignupSurfaceOpen = false
	/**
	 * Set by the celebration overlay, whichever celebration it shows, from
	 * opening until its exit has finished.
	 */
	@observable public isCelebrationOpen = false
	/**
	 * The screen shown asks for the home area: set from the navigation to it
	 * until the home-area prompt has left the screen.
	 */
	@observable public isHomeAreaPromptOpen = false

	private readonly listeners = new Set<() => void>()

	/**
	 * Call `listener` whenever one of these surfaces opens or closes (the
	 * guide moments wait while it is open). Returns the unsubscribe function.
	 */
	public onChange(listener: () => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	public isPostSignupSurfaceOpenChanged(): void {
		this.notify()
	}

	public isCelebrationOpenChanged(): void {
		this.notify()
	}

	public isHomeAreaPromptOpenChanged(): void {
		this.notify()
	}

	private notify(): void {
		for (const listener of this.listeners) listener()
	}
}
