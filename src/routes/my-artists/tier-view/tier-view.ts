import { tasksSettled } from '@aurelia/runtime'
import { bindable, computed, INode, queueTask, resolve, watch } from 'aurelia'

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
/**
 * A finger must rest this long on a card before the card is lifted, so that a
 * swipe that starts on a card still scrolls a view full of cards. A pen waits
 * like a finger, because `touch-action: pan-y` applies to it too; a mouse lifts
 * the card as soon as it moves.
 */
const HOLD_MS = 200
/** A drop target is this tall at the least and at the most (px). */
const TARGET_MIN = 64
const TARGET_MAX = 120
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
 *
 * Outside edit mode the view is for looking: the browser scrolls it and no
 * card moves. In edit mode, from the moment an artist is lifted or selected
 * until it is moved or let go, the view carries `data-moving` and each row
 * is one drop target (tier-move.css). The rows close up and come back, and the
 * scroll position the fan had comes back with them.
 */
export class TierView {
	@bindable public artists: MyArtist[] = []
	/** The ids of the artists kept off the image. */
	@bindable public excluded: string[] = []
	/** Names the artist the guide moment asks the fan to move. */
	@bindable public guideId = ''
	/** What a screen reader hears after a move, set by the route. */
	@bindable public announcement = ''
	/** Edit mode of the route: the only time an artist moves. */
	@bindable public editing = false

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
	/** Which run of the demonstration is current; a stale one stops. */
	private demoRun = 0
	private press: {
		artist: MyArtist
		card: HTMLElement | null
		pointerId: number
		x: number
		y: number
		/** The card's place when it was lifted, which the drag is measured from. */
		rect: DOMRect | null
		dragging: boolean
		/** The selection the lift cleared, put back when the lift was only a tap. */
		selected: string
		/** Whether the pointer has moved since the card was lifted. */
		travelled: boolean
		/** For a finger: the wait before the card is lifted. */
		hold: ReturnType<typeof setTimeout> | null
	} | null = null
	/** Whether the rows are drop targets (`data-moving` is set). */
	private moveStarted = false
	/** The view's scroll position when the move began. */
	private savedScroll = 0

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

	/** The artist being moved: lifted by the finger, or selected by tap. */
	public get moving(): MyArtist | undefined {
		return (
			this.selected ?? this.artists.find((a) => a.artist.id === this.draggingId)
		)
	}

	/** The row the artist being moved comes from, marked as its current row. */
	public get movingRow(): TierRowKey | '' {
		const artist = this.moving
		return artist ? this.rowOf(artist) : ''
	}

	/** The row an artist stands in, to say where a selected artist is moved from. */
	@computed
	public rowOf(artist: MyArtist): TierRowKey {
		// By id: the artist a template hands back may be Aurelia's observing
		// wrapper of the one the rows hold.
		return (
			this.rows.find((r) =>
				r.artists.some((a) => a.artist.id === artist.artist.id),
			)?.key ?? 'excluded'
		)
	}

	// --- Tap, then tap a row ---

	public toggle(artist: MyArtist): void {
		this.stopDemo()
		if (this.selectedId === artist.artist.id) {
			this.selectedId = ''
			this.status = ''
			this.endMove()
			return
		}
		this.beginMove()
		this.selectedId = artist.artist.id
		this.status = artist.artist.name
		navigator.vibrate?.(10)
	}

	public moveSelectedTo(row: TierRowKey): void {
		const artist = this.selected
		if (!artist) return
		this.selectedId = ''
		this.status = ''
		if (this.rowOf(artist) === row) {
			this.endMove()
			return
		}
		this.emit(artist, row)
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

	// --- Drag ---

	/**
	 * A card takes the pointer at once: it does not scroll the page
	 * (`touch-action: none`), and the capture keeps its moves coming wherever
	 * the finger goes.
	 */
	public pressed(event: PointerEvent, artist: MyArtist): void {
		// A second finger does not take over the artist the first one holds.
		if (!this.editing || event.button !== 0) return
		// ...unless that card is gone (removed mid-press): no pointerup comes for it.
		if (this.press?.card?.isConnected) return
		this.stopDemo()
		// A new press means the click of the escaped drag never came.
		this.escapedDrag = false
		const card = event.currentTarget as HTMLElement | null
		this.press = {
			artist,
			card,
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			rect: null,
			dragging: false,
			selected: '',
			travelled: false,
			hold: null,
		}
		card?.setPointerCapture?.(event.pointerId)
		if (event.pointerType !== 'mouse' && event.pointerType !== undefined) {
			const press = this.press
			press.hold = setTimeout(() => {
				press.hold = null
				if (this.press === press) this.lift(press)
			}, HOLD_MS)
		}
	}

	public moved(event: PointerEvent): void {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dx = event.clientX - press.x
		const dy = event.clientY - press.y
		if (!press.dragging) {
			if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
			// A finger that moves before the hold is over is a swipe: the view
			// scrolls, and the card stays where it is.
			if (press.hold) {
				this.release()
				return
			}
			this.lift(press)
		}
		if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) press.travelled = true
		const { rect, card } = press
		if (rect && card) {
			card.style.setProperty('--_x', `${rect.left + dx}px`)
			card.style.setProperty('--_y', `${rect.top + dy}px`)
		}
		const row = document
			.elementFromPoint(event.clientX, event.clientY)
			?.closest<HTMLElement>('[data-tier-row]')
		const over = (row?.dataset.tierRow as TierRowKey | undefined) ?? ''
		// Over the row it comes from, a drop moves nothing: no target to show.
		this.overRow = over === this.movingRow ? '' : over
	}

	public released(event: PointerEvent): void {
		const press = this.press
		if (!press || event.pointerId !== press.pointerId) return
		const dropped = press.dragging ? this.overRow : ''
		const artist = press.artist
		const wasDragging = press.dragging
		const travelled = press.travelled
		this.release()
		if (!wasDragging) return
		// A finger that rested and lifted again in place is a tap: the click
		// that follows selects the artist.
		if (!travelled) {
			// The click then toggles what was selected before the lift.
			this.selectedId = press.selected
			this.endMove()
			return
		}
		// A drag ends in a click on the artist; it must not also select it.
		this.holdClick()
		if (dropped && this.rowOf(artist) !== dropped) this.emit(artist, dropped)
		else this.endMove()
	}

	public cancelled(): void {
		// A cancelled gesture sends no click.
		this.escapedDrag = false
		this.release()
		this.endMove()
	}

	/**
	 * The card leaves its row: it is drawn `position: fixed` at the place it
	 * had, so that it stays under the finger while the rows close up beneath it.
	 */
	private lift(press: NonNullable<TierView['press']>): void {
		press.dragging = true
		press.selected = this.selectedId
		const rect = press.card?.getBoundingClientRect() ?? null
		press.rect = rect
		if (rect && press.card) {
			press.card.style.setProperty('--_x', `${rect.left}px`)
			press.card.style.setProperty('--_y', `${rect.top}px`)
			press.card.style.setProperty('--_width', `${rect.width}px`)
			this.element.style.setProperty(
				'--_width',
				`${Math.min(rect.width, 200)}px`,
			)
		}
		this.beginMove()
		this.draggingId = press.artist.artist.id
		this.selectedId = ''
		this.status = ''
		navigator.vibrate?.(10)
	}

	private suppressClick = false
	/** Escape ended a drag whose finger is still down: its click is still to come. */
	private escapedDrag = false

	/** The artist button's click: a selection, unless a drag just ended. */
	public clicked(artist: MyArtist): void {
		if (this.escapedDrag) {
			this.escapedDrag = false
			return
		}
		if (!this.editing || this.suppressClick) return
		this.toggle(artist)
	}

	private holdClick(): void {
		this.suppressClick = true
		setTimeout(() => {
			this.suppressClick = false
		}, 0)
	}

	private release(): void {
		if (this.press?.hold) clearTimeout(this.press.hold)
		const card = this.press?.card
		card?.style.removeProperty('--_x')
		card?.style.removeProperty('--_y')
		card?.style.removeProperty('--_width')
		this.press = null
		this.draggingId = ''
		this.overRow = ''
	}

	// --- The rows as drop targets ---

	/**
	 * The rows close up into drop targets. Before they do, the view records the
	 * scroll position and keeps the rows' height as their minimum, so the
	 * position can be put back (design.md decision 2); the four targets share
	 * the height the fan can see.
	 */
	private beginMove(): void {
		if (this.moveStarted) return
		this.moveStarted = true
		const view = this.element
		const rows = view.querySelector<HTMLElement>('.tier-rows')
		const style = getComputedStyle(view)
		const px = (value: string) => Number.parseFloat(value) || 0
		const visible =
			view.clientHeight -
			px(style.paddingBlockStart) -
			px(style.paddingBlockEnd)
		const gap = rows ? px(getComputedStyle(rows).rowGap) : 0
		const target = Math.min(
			TARGET_MAX,
			Math.max(TARGET_MIN, (visible - 3 * gap) / 4),
		)
		this.savedScroll = view.scrollTop
		rows?.style.setProperty('--_rest-height', `${rows.offsetHeight}px`)
		view.style.setProperty('--_target-height', `${target}px`)
		view.toggleAttribute('data-moving', true)
		view.scrollTop = 0
	}

	/**
	 * The rows open again, and the scroll position comes back at once: the
	 * rows' height was kept, so the browser has not clamped it.
	 */
	private endMove(): void {
		if (!this.moveStarted) return
		this.moveStarted = false
		this.element.toggleAttribute('data-moving', false)
		// The fan keeps the place they were at, wherever the artist went. The
		// rows keep their height until they have opened again, so the browser
		// does not clamp the scroll position meanwhile.
		this.element.scrollTop = this.savedScroll
		void this.rowsOpened()
	}

	private clearRest(): void {
		this.element
			.querySelector<HTMLElement>('.tier-rows')
			?.style.removeProperty('--_rest-height')
	}

	private async rowsOpened(): Promise<void> {
		await Promise.all(
			(this.element.getAnimations?.({ subtree: true }) ?? []).map((a) =>
				a.finished.catch(() => undefined),
			),
		)
		if (!this.moveStarted) this.clearRest()
	}

	/** Escape lets the artist go. */
	private readonly keydown = (event: KeyboardEvent): void => {
		if (event.key !== 'Escape' || !this.moveStarted) return
		// The click that follows the release of a dragged card must not select it.
		if (this.press?.dragging) this.escapedDrag = true
		this.release()
		this.selectedId = ''
		this.status = ''
		this.endMove()
	}

	public attached(): void {
		this.element.toggleAttribute('data-editing', this.editing)
		document.addEventListener('keydown', this.keydown)
		// A lifted card is carried by the finger, so the view must not scroll
		// under it; only a listener that can cancel the touch stops that.
		this.element.addEventListener('touchmove', this.carry, { passive: false })
	}

	private readonly carry = (event: TouchEvent): void => {
		if (this.press?.dragging && event.cancelable) event.preventDefault()
	}

	/** Leaving edit mode lets go of any artist. */
	public editingChanged(editing: boolean): void {
		this.element.toggleAttribute('data-editing', editing)
		if (editing) return
		this.release()
		this.selectedId = ''
		this.status = ''
		this.endMove()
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

	/**
	 * What a fan does, shown once the line is up and then again and again: the
	 * card is lifted, the rows close into drop targets, and the card is carried
	 * to AWAY and let go of. It moves no artist. Each step waits for the one
	 * before it to be painted or to finish, never for a guessed time.
	 */
	private startDemo(): void {
		if (!this.showsDemo || this.press) return
		const run = ++this.demoRun
		const live = () => this.demoRun === run && this.showsDemo
		void (async () => {
			while (live()) {
				const card = this.element.querySelector<HTMLElement>(
					`[data-tier-artist="${this.guideId}"]`,
				)
				if (!card?.animate) return
				const rect = card.getBoundingClientRect()
				card.style.setProperty('--_x', `${rect.left}px`)
				card.style.setProperty('--_y', `${rect.top}px`)
				card.style.setProperty('--_width', `${rect.width}px`)
				this.beginMove()
				this.draggingId = this.guideId
				await tasksSettled()
				await this.rowsSettled()
				const away = this.element.querySelector(
					'[data-tier-row="away"] .tier-band',
				)
				if (!live() || !away) break
				const to = away.getBoundingClientRect()
				const from = `${rect.left}px ${rect.top}px`
				const carried = `${to.right - rect.width - 12}px ${to.top + (to.height - rect.height) / 2}px`
				this.demo = card.animate(
					[
						{ translate: from, offset: 0 },
						{ translate: from, offset: 0.2 },
						{ translate: carried, offset: 0.65 },
						{ translate: carried, offset: 1 },
					],
					{ duration: DEMO_MS, easing: 'ease-in-out', fill: 'forwards' },
				)
				await this.demo.finished.catch(() => undefined)
				this.demo?.cancel()
				this.demo = null
				this.endDemoMove(card)
				await tasksSettled()
				await this.rowsSettled()
			}
		})()
	}

	/** The rows have finished closing or opening. */
	private async rowsSettled(): Promise<void> {
		await Promise.all(
			this.element
				.getAnimations({ subtree: true })
				.filter((a) => a instanceof CSSTransition)
				.map((a) => a.finished.catch(() => undefined)),
		)
	}

	private endDemoMove(card: HTMLElement | null): void {
		card?.style.removeProperty('--_x')
		card?.style.removeProperty('--_y')
		card?.style.removeProperty('--_width')
		this.draggingId = ''
		this.endMove()
	}

	private stopDemo(): void {
		this.demoRun++
		this.demo?.cancel()
		this.demo = null
		if (this.draggingId && !this.press) {
			this.endDemoMove(
				this.element.querySelector<HTMLElement>(
					`[data-tier-artist="${this.draggingId}"]`,
				),
			)
		}
	}

	public detaching(): void {
		this.stopDemo()
		this.release()
		document.removeEventListener('keydown', this.keydown)
		this.element.removeEventListener('touchmove', this.carry)
		this.endMove()
	}

	private emit(artist: MyArtist, row: TierRowKey): void {
		this.endMove()
		this.element.dispatchEvent(
			new CustomEvent<TierMoveDetail>('tier-move', {
				bubbles: true,
				detail: { artist, row },
			}),
		)
	}
}
