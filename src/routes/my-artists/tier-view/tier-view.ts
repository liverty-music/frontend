import { bindable, computed, INode, queueTask, resolve, watch } from 'aurelia'
import { artistTileColors } from '../../../adapter/view/artist-color'
import { artistHue } from '../../../adapter/view/artist-colors'
import { HYPE_TIERS } from '../../../adapter/view/hype-display'
import { IAnimationPreference } from '../../../services/animation-preference'
import { IGuideService } from '../../../services/guide-service'
import type { MyArtist } from '../my-artists-route'
import { groupByTierRow, TIER_ROW_KEYS, type TierRowKey } from './tier-rows'

/** Detail of the `tier-move` event: the artist and the row it is moved to. */
export interface TierMoveDetail {
	artist: MyArtist
	row: TierRowKey
}

/** A pointer that moves this far (px) drags; less is a tap. */
const DRAG_THRESHOLD = 6
/** One showing of the guide's demonstration: rest, carry, rest (ms). */
const DEMO_MS = 2000

interface RowView {
	key: TierRowKey
	/** The brand name shown in every language; empty for the kept-off row. */
	name: string
	artists: MyArtist[]
}

/**
 * The Tier view of My Artists: the followed artists in the rows AWAY, NEARBY
 * and HOME, and 「画像に載せない」 for those kept off the tier list image. An artist
 * moves by dragging it onto a row, or by tapping it and then the row (WCAG
 * 2.5.7: no move needs a dragging movement). The route owns what a move means
 * and tells the view nothing back: it reads the `tier-move` event.
 */
export class TierView {
	@bindable public artists: MyArtist[] = []
	/** The ids of the artists kept off the image. */
	@bindable public excluded: string[] = []
	/** Names the artist the guide moment asks the fan to move. */
	@bindable public guideId = ''
	/** What a screen reader hears after a move, set by the route. */
	@bindable public announcement = ''

	public readonly keys = TIER_ROW_KEYS
	public readonly tiers = HYPE_TIERS
	public selectedId = ''
	/** The row the dragged artist is over. */
	public overRow: TierRowKey | '' = ''
	public draggingId = ''
	/** Names the artist a screen reader hears selected. */
	public status = ''

	private readonly element = resolve(INode) as HTMLElement
	private readonly guide = resolve(IGuideService)
	private readonly motion = resolve(IAnimationPreference)
	private demo: Animation | null = null
	private press: {
		artist: MyArtist
		pointerId: number
		x: number
		y: number
		dragging: boolean
	} | null = null

	public get rows(): RowView[] {
		const grouped = groupByTierRow(
			this.artists,
			(a) => a.artist.id,
			(a) => a.hype,
			new Set(this.excluded),
		)
		return this.keys.map((key) => ({
			key,
			name: key === 'excluded' ? '' : key.toUpperCase(),
			artists: grouped[key],
		}))
	}

	public get selected(): MyArtist | undefined {
		return this.artists.find((a) => a.artist.id === this.selectedId)
	}

	/** The row an artist stands in, to say where a selected artist is moved from. */
	@computed
	public rowOf(artist: MyArtist): TierRowKey {
		return this.rows.find((r) => r.artists.includes(artist))?.key ?? 'excluded'
	}

	// --- Tap, then tap a row ---

	public toggle(artist: MyArtist): void {
		this.selectedId =
			this.selectedId === artist.artist.id ? '' : artist.artist.id
		this.status = this.selectedId ? artist.artist.name : ''
	}

	public moveSelectedTo(row: TierRowKey): void {
		const artist = this.selected
		if (!artist) return
		this.selectedId = ''
		this.status = ''
		if (this.rowOf(artist) !== row) this.emit(artist, row)
	}

	/** The artists in the three level rows, as the image lists them. */
	public get listed(): MyArtist[] {
		return this.rows.flatMap((r) => (r.key === 'excluded' ? [] : r.artists))
	}

	public get excludedCount(): number {
		return this.artists.length - this.listed.length
	}

	/** The row of the artist the guide moment asks the fan to move. */
	public get guideRow(): TierRowKey {
		return (
			this.rows.find((r) => r.artists.some((a) => a.artist.id === this.guideId))
				?.key ?? 'nearby'
		)
	}

	public colorsOf(artist: MyArtist): readonly [string, string] {
		return artistTileColors(artistHue(artist.artist.name))
	}

	// --- Drag ---

	/**
	 * A card takes the pointer at once: it does not scroll the page
	 * (`touch-action: none`), and the capture keeps its moves coming wherever
	 * the finger goes.
	 */
	public pressed(event: PointerEvent, artist: MyArtist): void {
		if (event.button !== 0) return
		this.stopDemo()
		this.press = {
			artist,
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			dragging: false,
		}
		const card = event.currentTarget as HTMLElement | null
		card?.setPointerCapture?.(event.pointerId)
	}

	public moved(event: PointerEvent): void {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dx = event.clientX - press.x
		const dy = event.clientY - press.y
		if (!press.dragging) {
			if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
			press.dragging = true
			this.draggingId = press.artist.artist.id
			this.selectedId = ''
			this.status = ''
		}
		this.element.style.setProperty('--drag-x', `${dx}px`)
		this.element.style.setProperty('--drag-y', `${dy}px`)
		const row = document
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>('[data-tier-row]')
		this.overRow = (row?.dataset.tierRow as TierRowKey | undefined) ?? ''
	}

	public released(event: PointerEvent): void {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dropped = press.dragging ? this.overRow : ''
		const artist = press.artist
		const wasDragging = press.dragging
		this.release()
		if (!wasDragging) return
		// A drag ends in a click on the artist; it must not also select it.
		this.suppressClick = true
		setTimeout(() => {
			this.suppressClick = false
		}, 0)
		if (dropped && this.rowOf(artist) !== dropped) this.emit(artist, dropped)
	}

	public cancelled(): void {
		this.release()
	}

	private suppressClick = false

	/** The artist button's click: a selection, unless a drag just ended. */
	public clicked(artist: MyArtist): void {
		if (this.suppressClick) return
		this.toggle(artist)
	}

	private release(): void {
		this.press = null
		this.draggingId = ''
		this.overRow = ''
		this.element.style.removeProperty('--drag-x')
		this.element.style.removeProperty('--drag-y')
	}

	// --- The guide moment's demonstration ---

	/** A finger carries the artist's card to AWAY, once the line is shown. */
	public get showsDemo(): boolean {
		return (
			this.guide.current === 'myArtists.tier' &&
			this.guide.lineShown &&
			!this.motion.reducedMotion
		)
	}

	@watch((vm: TierView) => vm.showsDemo)
	protected demoChanged(shows: boolean): void {
		this.stopDemo()
		// After the finger is rendered on the card.
		if (shows) queueTask(() => this.startDemo())
	}

	private startDemo(): void {
		if (!this.showsDemo || this.press) return
		const card = this.element.querySelector<HTMLElement>(
			`[data-tier-artist="${this.guideId}"]`,
		)
		const away = this.element.querySelector(
			'[data-tier-row="away"] :is(.tier-artists, .tier-empty)',
		)
		if (!card?.animate || !away) return
		const from = card.getBoundingClientRect()
		const to = away.getBoundingClientRect()
		const rest = '0px 0px'
		const carried = `${to.left - from.left}px ${to.top - from.top}px`
		this.demo = card.animate(
			[
				{ translate: rest, offset: 0 },
				{ translate: rest, offset: 0.2 },
				{ translate: carried, offset: 0.65 },
				{ translate: carried, offset: 1 },
			],
			{ duration: DEMO_MS, iterations: Infinity, easing: 'ease-in-out' },
		)
	}

	private stopDemo(): void {
		this.demo?.cancel()
		this.demo = null
	}

	public detaching(): void {
		this.stopDemo()
		this.release()
	}

	private emit(artist: MyArtist, row: TierRowKey): void {
		this.element.dispatchEvent(
			new CustomEvent<TierMoveDetail>('tier-move', {
				bubbles: true,
				detail: { artist, row },
			}),
		)
	}
}
