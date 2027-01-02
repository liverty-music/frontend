import { ILogger, resolve } from 'aurelia'

import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { shareFile } from '../../lib/share/share-file'
import type {
	LineupScreen,
	ShareImagesOutcome,
	SharePreviewKind,
} from '../../services/analytics-events'
import { IQuestStore } from '../../services/quest-store'

/** One image a preview can post. */
export interface SharePreviewImage {
	/** What the caller calls it, handed back by `report`. */
	id: string
	/** Shown under the image when the fan chooses between two. */
	name: string
	/** The text alternative: what the image is. */
	alt: string
	/** The name the file is shared or downloaded with. */
	fileName: string
	/** Draw the image as a PNG. */
	draw(): Promise<Blob>
}

/** What a preview shows, once the caller has read it. */
export interface SharePreviewContent {
	/** The images, the one selected on opening first. Empty: nothing to share. */
	images: readonly SharePreviewImage[]
	/** The artists or concerts the images show. */
	itemCount: number
	/** Said instead of images when there are none. */
	emptyMessage?: string
}

/** What a screen hands the preview to open it. */
export interface SharePreviewRequest {
	kind: SharePreviewKind
	/** The screen that opens it, for the usage event. */
	screen: LineupScreen
	/** The sheet's heading. */
	heading: string
	/** The images' hashtag, shared as the text. */
	hashtag: string
	/** The address shared with the images, naming the campaign. */
	address: string
	/** Read what to show. Run again when the fan retries. */
	load(): Promise<SharePreviewContent>
	/** The fan's share ended: report the caller's own usage event. */
	report(
		outcome: ShareImagesOutcome,
		imageIds: string[],
		itemCount: number,
	): void
}

/** An image as drawn: the very file that is shared, and its address on screen. */
interface DrawnImage {
	id: string
	name: string
	alt: string
	file: File
	url: string
	selected: boolean
}

/**
 * The share preview (OpenSpec
 * `components/infrastructure/fan/web/global/share-preview`): a bottom sheet
 * that shows the images a fan is about to post, lets them choose among two, and
 * hands the chosen files to the device. It draws every image when it opens and
 * shares those same files, so what the fan sees is what is posted, and the tap
 * reaches `navigator.share()` without waiting for a drawing. It knows nothing
 * of what the images are about.
 */
export class SharePreview {
	public isOpen = false
	/**
	 * `idle` while there is nothing to show: the closed sheet's content stays in
	 * the page, where a loading placeholder would read as the page still loading.
	 */
	public state: 'idle' | 'loading' | 'ready' | 'empty' | 'failed' = 'idle'
	/** Why the images could not be made, for the page error. */
	public cause: FailureCause = 'service'
	/** Why the last press of Share shared nothing. */
	public shareFailure: ActionFailure | null = null
	public heading = ''
	public images: DrawnImage[] = []
	public emptyMessage = ''
	/**
	 * The images being made: one placeholder each. 0 until what to show has been
	 * read, and when there is nothing.
	 */
	public placeholders = 0

	private request: SharePreviewRequest | null = null
	private itemCount = 0
	/** Bumped on every open and close, so a late drawing is dropped. */
	private generation = 0
	/** The opening of this preview has been reported. */
	private reported = false
	/** The device's share sheet is open. */
	private sharing = false

	private readonly quests = resolve(IQuestStore)
	private readonly device = resolve(IShareDevice)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('SharePreview')

	public get selectedCount(): number {
		return this.images.filter((image) => image.selected).length
	}

	public get canShare(): boolean {
		return this.state === 'ready' && this.selectedCount > 0
	}

	/** "Share" for one image, "Share 2 images" for both. */
	public get shareLabelKey(): string {
		return this.selectedCount > 1
			? 'sharePreview.shareMany'
			: 'sharePreview.share'
	}

	public open(request: SharePreviewRequest): void {
		this.release()
		this.request = request
		this.heading = request.heading
		this.reported = false
		this.isOpen = true
		void this.make()
	}

	public close(): void {
		this.isOpen = false
		this.generation++
	}

	/** The sheet has left the screen: the images are no longer shown. */
	public onHidden(): void {
		if (!this.isOpen) this.release()
	}

	public detaching(): void {
		this.close()
		this.release()
	}

	/** Read what to show and draw it. */
	public async make(): Promise<void> {
		const request = this.request
		if (!request) return
		const generation = ++this.generation
		this.placeholders = 0
		// A page error stays while it tries again.
		if (this.state !== 'failed') this.state = 'loading'
		try {
			const content = await request.load()
			if (generation !== this.generation) return
			this.itemCount = content.itemCount
			if (!this.reported) {
				this.reported = true
				this.analytics.capture(Events.SharePreviewOpened, {
					kind: request.kind,
					screen: request.screen,
					item_count: content.itemCount,
				})
			}
			if (content.images.length === 0) {
				this.emptyMessage = content.emptyMessage ?? ''
				this.state = 'empty'
				return
			}
			this.placeholders = content.images.length
			const blobs = await Promise.all(
				content.images.map((image) => image.draw()),
			)
			if (generation !== this.generation) return
			this.images = content.images.map((image, i) => {
				const file = new File([blobs[i]], image.fileName, {
					type: 'image/png',
				})
				return {
					id: image.id,
					name: image.name,
					alt: image.alt,
					file,
					url: URL.createObjectURL(file),
					selected: i === 0,
				}
			})
			this.state = 'ready'
		} catch (err) {
			if (generation !== this.generation) return
			this.logger.warn('Making the share images failed', { error: err })
			this.cause = failureCause(err)
			this.state = 'failed'
		}
	}

	/** Hand the chosen images to the device in one share. */
	public async share(): Promise<void> {
		const request = this.request
		const chosen = this.images.filter((image) => image.selected)
		if (!request || !this.canShare || this.sharing) return
		this.sharing = true
		this.shareFailure = null
		this.quests.recordShare(
			request.kind === 'tier' ? 'share-tier-list' : 'share-lineup',
		)
		const report = (outcome: ShareImagesOutcome): void =>
			request.report(
				outcome,
				chosen.map((image) => image.id),
				this.itemCount,
			)
		try {
			const outcome = await shareFile(this.device, {
				files: chosen.map((image) => image.file),
				text: request.hashtag,
				url: request.address,
			})
			report(outcome === 'shared' ? 'completed' : outcome)
			if (outcome !== 'cancelled') this.close()
		} catch (err) {
			report('failed')
			this.logger.warn('Sharing the images failed', { error: err })
			this.shareFailure = this.failureSnack.beside(
				this.isOpen,
				actionFailure('sharePreview.shareFailed', err),
			)
		} finally {
			this.sharing = false
		}
	}

	private release(): void {
		this.shareFailure = null
		for (const image of this.images) URL.revokeObjectURL(image.url)
		this.images = []
		this.placeholders = 0
		this.emptyMessage = ''
		this.state = 'idle'
	}
}
