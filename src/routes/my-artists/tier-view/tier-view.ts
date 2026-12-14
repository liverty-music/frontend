import { bindable, computed, INode, resolve } from 'aurelia'
import { HYPE_TIERS } from '../../../adapter/view/hype-display'
import type { MyArtist } from '../my-artists-route'
import { groupByTierRow, TIER_ROW_KEYS, type TierRowKey } from './tier-rows'

/** Detail of the `tier-move` event: the artist and the row it is moved to. */
export interface TierMoveDetail {
	artist: MyArtist
	row: TierRowKey
}

/** A pointer that moves this far (px) starts a drag. */
const DRAG_THRESHOLD = 6
/** A touch must rest this long (ms) before it drags, so a swipe still scrolls. */
const LONG_PRESS_MS = 350

interface RowView {
	key: TierRowKey
	/** The brand name shown in every language; empty for the kept-off row. */
	name: string
	artists: MyArtist[]
}

/**
 * The Tier view of My Artists: the followed artists in the rows AWAY, NEARBY
 * and HOME, and 「載せない」 for those kept off the tier list image. An artist
 * moves by dragging it onto a row, or by tapping it and then the row (WCAG
 * 2.5.7: no move needs a dragging movement). The route owns what a move means
 * and tells the view nothing back: it reads the `tier-move` event.
 */
export class TierView {
	@bindable public artists: MyArtist[] = []
	/** The ids of the artists kept off the image. */
	@bindable public excluded: string[] = []
	/** Names the first artist the guide moment lights up. */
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
	private press: {
		artist: MyArtist
		pointerId: number
		x: number
		y: number
		timer: ReturnType<typeof setTimeout> | null
		dragging: boolean
		touch: boolean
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

	// --- Drag ---

	public pressed(event: PointerEvent, artist: MyArtist): void {
		if (event.button !== 0 && event.pointerType === 'mouse') return
		const touch = event.pointerType === 'touch'
		this.press = {
			artist,
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			timer: touch
				? setTimeout(
						() => this.beginDrag(event.target as HTMLElement),
						LONG_PRESS_MS,
					)
				: null,
			dragging: false,
			touch,
		}
		document.addEventListener('pointermove', this.onMove)
		document.addEventListener('pointerup', this.onUp)
		document.addEventListener('pointercancel', this.onCancel)
	}

	private readonly onMove = (event: PointerEvent): void => {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dx = event.clientX - press.x
		const dy = event.clientY - press.y
		if (!press.dragging) {
			if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
			// A touch that moves before the long press is a scroll.
			if (press.touch) {
				this.release()
				return
			}
			this.beginDrag(
				document.querySelector(
					`[data-tier-artist="${press.artist.artist.id}"]`,
				),
			)
		}
		this.element.style.setProperty('--drag-x', `${dx}px`)
		this.element.style.setProperty('--drag-y', `${dy}px`)
		const row = document
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>('[data-tier-row]')
		this.overRow = (row?.dataset.tierRow as TierRowKey | undefined) ?? ''
	}

	private beginDrag(target: Element | null): void {
		const press = this.press
		if (!press) return
		press.dragging = true
		this.draggingId = press.artist.artist.id
		this.selectedId = ''
		this.status = ''
		if (press.touch)
			document.addEventListener('touchmove', this.stopScroll, {
				passive: false,
			})
		target?.setPointerCapture?.(press.pointerId)
	}

	private readonly stopScroll = (event: TouchEvent): void => {
		event.preventDefault()
	}

	private readonly onUp = (event: PointerEvent): void => {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dropped = press.dragging ? this.overRow : ''
		const artist = press.artist
		const wasDragging = press.dragging
		this.release()
		if (!wasDragging) return
		// A drag ends in a click on the artist; it must not also select it.
		this.suppressClick = true
		queueMicrotask(() => {
			setTimeout(() => {
				this.suppressClick = false
			}, 0)
		})
		if (dropped && this.rowOf(artist) !== dropped) this.emit(artist, dropped)
	}

	private readonly onCancel = (): void => this.release()

	private suppressClick = false

	/** The artist button's click: a selection, unless a drag just ended. */
	public clicked(artist: MyArtist): void {
		if (this.suppressClick) return
		this.toggle(artist)
	}

	private release(): void {
		const press = this.press
		if (press?.timer) clearTimeout(press.timer)
		this.press = null
		this.draggingId = ''
		this.overRow = ''
		this.element.style.removeProperty('--drag-x')
		this.element.style.removeProperty('--drag-y')
		document.removeEventListener('pointermove', this.onMove)
		document.removeEventListener('pointerup', this.onUp)
		document.removeEventListener('pointercancel', this.onCancel)
		document.removeEventListener('touchmove', this.stopScroll)
	}

	public detaching(): void {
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
