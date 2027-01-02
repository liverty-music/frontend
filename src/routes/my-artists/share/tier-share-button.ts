import { I18N } from '@aurelia/i18n'
import { bindable, ILogger, INode, resolve, watch } from 'aurelia'

import { artistHue } from '../../../adapter/view/artist-colors'
import type { DisplayNameSheet } from '../../../components/display-name-sheet/display-name-sheet'
import { type FailureCause, failureCause } from '../../../failure/failure-cause'
import { IFailureSnack } from '../../../failure/failure-snack'
import { shareAddress } from '../../../lib/share/share-address'
import { IShareDevice } from '../../../lib/share/share-device'
import { shareFile } from '../../../lib/share/share-file'
import { pathOf } from '../../../route-specs'
import type { ShareImagesOutcome } from '../../../services/analytics-events'
import { IQuestStore } from '../../../services/quest-store'
import { IUserStore } from '../../../services/user-store'
import type { MyArtist } from '../my-artists-route'

/** Detail of the `tier-shared` event: how the fan's share ended. */
export interface TierSharedDetail {
	outcome: ShareImagesOutcome
	artistCount: number
	excludedCount: number
	/** The shared image showed a display name. */
	hasDisplayName: boolean
}

/**
 * 「この Tier 表を Share」: draws the tier list image of the rows as they are, so
 * the tap opens the device's share sheet at once, with the hashtag and the
 * Welcome address. A browser that cannot share files downloads the image.
 * Beside it stands the display name the image shows, which opens the sheet
 * that sets it.
 */
export class TierShareButton {
	/** The artists in the rows AWAY, NEARBY and HOME, in that order. */
	@bindable public artists: MyArtist[] = []
	/** The artists kept off the image. */
	@bindable public excludedCount = 0

	public state: 'drawing' | 'ready' | 'failed' = 'drawing'
	public cause: FailureCause = 'service'
	public file: File | null = null
	private artistCount = 0
	/** The drawn image shows a display name. */
	private drawnWithName = false
	/** Bumped on every drawing, so a late one is dropped. */
	private generation = 0
	/** The device's share sheet is open. */
	private sharing = false

	/** Set by the template. */
	public displayNameSheet?: DisplayNameSheet

	public readonly userStore = resolve(IUserStore)
	private readonly element = resolve(INode) as HTMLElement
	private readonly quests = resolve(IQuestStore)
	private readonly device = resolve(IShareDevice)
	private readonly failureSnack = resolve(IFailureSnack)
	public readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('TierShareButton')

	public get canShare(): boolean {
		return this.state === 'ready' && this.file !== null
	}

	/** What the image shows: a change of it draws the image again. */
	public get drawn(): string {
		const name = this.userStore.currentDisplayName ?? ''
		return `${name}\n${this.artists.map((a) => `${a.artist.name}\n${a.hype}`).join('\n')}`
	}

	public openDisplayName(): void {
		this.displayNameSheet?.open('tier')
	}

	public attached(): void {
		void this.draw()
	}

	public detaching(): void {
		this.generation++
	}

	@watch((vm: TierShareButton) => vm.drawn)
	public async draw(): Promise<void> {
		const generation = ++this.generation
		this.file = null
		// Trying again keeps the error shown until the image is there.
		if (this.state !== 'failed') this.state = 'drawing'
		const artists = this.artists.map((a) => ({
			name: a.artist.name,
			hue: artistHue(a.artist.name),
			hype: a.hype,
		}))
		// Nothing in the rows: nothing to share.
		if (artists.length === 0) {
			this.state = 'ready'
			return
		}
		const displayName = this.userStore.currentDisplayName ?? undefined
		const tr = (key: string, options?: Record<string, unknown>): string =>
			this.i18n.tr(key, options)
		try {
			// The drawing code is not needed before the Tier view is on screen.
			const { renderTierImage, TIER_ARTIST_LIMIT, tierArtists } =
				await import('./tier-image')
			const image = await renderTierImage({
				artists,
				displayName,
				text: {
					title: [tr('tierShare.title1'), tr('tierShare.title2')],
					captions: {
						away: tr('tierShare.away'),
						nearby: tr('tierShare.nearby'),
						home: tr('tierShare.home'),
					},
					more: (count) => tr('tierShare.more', { count }),
				},
			})
			if (generation !== this.generation) return
			this.artistCount = Math.min(
				tierArtists(artists).length,
				TIER_ARTIST_LIMIT,
			)
			this.drawnWithName = displayName !== undefined
			this.file = new File([image], 'liverty-tier-list.png', {
				type: 'image/png',
			})
			this.state = 'ready'
		} catch (err) {
			if (generation !== this.generation) return
			this.logger.warn('Making the tier list image failed', { error: err })
			this.cause = failureCause(err)
			this.state = 'failed'
		}
	}

	public async share(): Promise<void> {
		const file = this.file
		if (!file || this.sharing) return
		this.sharing = true
		// Done by the press, whether or not anything is posted.
		this.quests.recordShare('share-tier-list')
		const report = (outcome: ShareImagesOutcome): void => {
			this.element.dispatchEvent(
				new CustomEvent<TierSharedDetail>('tier-shared', {
					bubbles: true,
					detail: {
						outcome,
						artistCount: this.artistCount,
						excludedCount: this.excludedCount,
						hasDisplayName: this.drawnWithName,
					},
				}),
			)
		}
		try {
			const outcome = await shareFile(this.device, {
				files: [file],
				text: this.i18n.tr('tierShare.hashtag'),
				url: shareAddress(
					window.location.origin,
					`/${pathOf('welcome')}`,
					'tier',
				),
			})
			report(outcome === 'shared' ? 'completed' : outcome)
		} catch (err) {
			report('failed')
			this.logger.warn('Sharing the tier list failed', { error: err })
			this.failureSnack.show('sharePreview.shareFailed', err)
		} finally {
			this.sharing = false
		}
	}
}
