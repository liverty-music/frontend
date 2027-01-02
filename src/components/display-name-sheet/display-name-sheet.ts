import { ConnectError } from '@connectrpc/connect'
import { ILogger, resolve } from 'aurelia'

import {
	type DisplayNameProblem,
	displayNameProblem,
} from '../../entities/display-name'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import type { DisplayNameSurface } from '../../services/analytics-events'
import { IUserStore } from '../../services/user-store'

/**
 * The bottom sheet where a guest or a signed-in fan sets, changes or removes
 * the display name their shared images show (OpenSpec
 * `components/infrastructure/fan/web/global/display-name-sheet`). The Tier view
 * and Settings open it.
 */
export class DisplayNameSheet {
	public isOpen = false
	/** The field's text. */
	public value = ''
	/** What is wrong with the field's name, shown at the field. */
	public problem: DisplayNameProblem | null = null
	/** Why the last save saved nothing. */
	public saveFailure: ActionFailure | null = null
	public saving = false

	private surface: DisplayNameSurface = 'settings'

	private readonly userStore = resolve(IUserStore)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('DisplayNameSheet')

	public open(surface: DisplayNameSurface): void {
		this.surface = surface
		// Never another name of the fan's: only the display name they chose.
		this.value = this.userStore.currentDisplayName ?? ''
		this.edited()
		this.isOpen = true
	}

	/** A save still running has no sheet to tell its failure in. */
	public unbinding(): void {
		this.isOpen = false
	}

	/** What was wrong was said of the text as it was. */
	public edited(): void {
		this.problem = null
		this.saveFailure = null
	}

	public async save(): Promise<void> {
		if (this.saving) return
		this.edited()
		const name = this.value.trim()
		this.problem = name ? displayNameProblem(name) : null
		if (this.problem) return
		if (name === (this.userStore.currentDisplayName ?? '')) {
			this.isOpen = false
			return
		}
		this.saving = true
		try {
			await this.userStore.saveDisplayName(name || null)
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.error('Failed to save the display name', { error: err })
			this.saveFailure = this.failureSnack.beside(
				this.isOpen,
				actionFailure('displayName.saveFailed', err),
			)
			return
		} finally {
			this.saving = false
		}
		// Never the name itself.
		this.analytics.capture(Events.DisplayNameChanged, {
			surface: this.surface,
			is_set: name !== '',
		})
		this.isOpen = false
	}
}
