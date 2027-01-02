export type SnackSeverity = 'info' | 'error'

export interface SnackAction {
	label: string
	callback: () => void
}

export interface SnackOptions {
	/** A second line: why, below what the message says. */
	detail?: string
	duration?: number
	action?: SnackAction
	onDismiss?: () => void
	/**
	 * Values for a message an app translates where it is shown: the organizer
	 * console publishes catalog keys as `message` and `action.label`, and its
	 * host translates them with these values.
	 */
	params?: Readonly<Record<string, unknown>>
	/**
	 * An `svg-icon` name shown instead of the severity's icon, or `null` for
	 * no leading icon (the fan app's update snack).
	 */
	icon?: string | null
	/**
	 * Makes the action button glow three times when the snack appears (the
	 * fan app's update snack). No glow under reduced motion.
	 */
	attention?: boolean
	/**
	 * A sender's key for its own snack: a new snack with the key of a shown or
	 * waiting one takes its place (My Artists keys its hype snack by artist).
	 */
	replaceKey?: string
}

const SEVERITY_ICONS: Readonly<Record<SnackSeverity, string>> = {
	info: 'ticket',
	error: 'warning',
}

export interface SnackHandle {
	dismiss(): void
}

/** Material 3 short snackbar duration (Compose `SnackbarDuration.Short`). */
export const SNACK_SHORT_MS = 4000
/** Material 3 long snackbar duration (Compose `SnackbarDuration.Long`). */
export const SNACK_LONG_MS = 10000
/** Longest message, in characters, that still gets the short duration. */
export const SNACK_SHORT_MAX_CHARS = 30

/** Typed event for triggering snack-bar notifications via IEventAggregator. */
export class Snack {
	public handle: SnackHandle | null = null

	constructor(
		public readonly message: string,
		public readonly severity: SnackSeverity = 'info',
		public readonly options?: SnackOptions,
	) {}

	/**
	 * How long the snack stays, following the Material 3 snackbar durations
	 * (Compose `SnackbarDuration.Short` 4 s / `Long` 10 s): with an action,
	 * long; without one, short for a message a reader takes in within 4 s
	 * (about 30 characters at 8 Japanese characters a second) and long
	 * beyond. A snack's own `duration` (e.g. `Infinity`) is kept.
	 *
	 * The length is the message, with its detail, as published. An app that publishes catalog
	 * keys translates them where it shows them, so it gives its snacks an
	 * explicit duration (the organizer console does).
	 */
	public get durationMs(): number {
		const own = this.options?.duration
		if (own !== undefined) return own
		if (this.options?.action) return SNACK_LONG_MS
		const text = [...this.message, ...(this.detail ?? '')]
		return text.length <= SNACK_SHORT_MAX_CHARS ? SNACK_SHORT_MS : SNACK_LONG_MS
	}

	/** The second line (`SnackOptions.detail`). */
	public get detail(): string | undefined {
		return this.options?.detail
	}

	public get action(): SnackAction | undefined {
		return this.options?.action
	}

	/** Values for a message the showing app translates (`SnackOptions.params`). */
	public get params(): Readonly<Record<string, unknown>> | undefined {
		return this.options?.params
	}

	/** Whether the action glows when the snack appears. */
	public get attention(): boolean {
		return this.options?.attention ?? false
	}

	/** The sender's key for its own snack (`SnackOptions.replaceKey`). */
	public get replaceKey(): string | undefined {
		return this.options?.replaceKey
	}

	/** The leading icon: the snack's own, the severity's, or '' for none. */
	public get icon(): string {
		const icon = this.options?.icon
		if (icon === null) return ''
		return icon ?? SEVERITY_ICONS[this.severity]
	}
}
