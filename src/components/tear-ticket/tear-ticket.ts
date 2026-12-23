import { bindable, INode, resolve } from 'aurelia'

import type { TicketPreset } from '../../routes/tickets/virtual-ticket/ticket-presets'
import { IAnimationPreference } from '../../services/animation-preference'

/** What one ticket shows. */
export interface TearTicketFace {
	artist: string
	title: string
	venue: string
	year: number
	month: number
	day: number
	/** The weekday in the fan's language. */
	weekday: string
	/** The artist's colour identity, a hue (0–359). */
	hue: number
	preset: TicketPreset
	/** The art above the facts. */
	artUrl: string
}

/** Perforations between the two notches; each gives way with its own click. */
const PERFORATIONS = 14
/** How far to the right tears the ticket, as a share of its width. */
const TEAR_AT = 0.5
/** How far to the left throws it away. */
const TOSS_AT = 0.32
/** A flick faster than this (px/ms) counts though it is short. */
const FLICK_SPEED = 0.55
const FLICK_TOSS_PX = 40
const FLICK_TEAR_PX = 50
/** A pointer that moves less than this has tapped. */
const TAP_PX = 6

const TOSS_MS = 300
const TEAR_MS = 420

let seals = 0

/**
 * A paper ticket the fan tears or throws away (timetable "Picking concerts by
 * tearing their tickets"): pulled right, the ticket comes off its stub along
 * the perforation; pulled left, it flies away whole. It moves only its own
 * elements and tells its parent what happened:
 *
 * - `ticket-perforation`: one perforation gave way.
 * - `ticket-torn` / `ticket-tossed`: the fan decided. The parent stops listing
 *   the ticket, and `detaching` plays the movement before Aurelia removes it.
 * - `ticket-leaving`: the movement has started; `detail.done` ends with it.
 */
export class TearTicket {
	@bindable public face!: TearTicketFace
	/** Lies under the top ticket: seen, not touched. */
	@bindable public under = false
	/** The ticket before this one is still leaving: not to be handled yet. */
	@bindable public locked = false
	/** Where a torn stub flies to. */
	@bindable public stubTarget: Element | null = null

	public readonly sealId = `tear-ticket-seal-${++seals}`

	public card!: HTMLElement
	public body!: HTMLElement
	public stub!: HTMLElement
	public skip!: HTMLElement
	public seal!: Element

	public isTorn = false
	/** Torn or thrown: on its way out. */
	public leaving = false
	private start: {
		x: number
		y: number
		time: number
		onStub: boolean
	} | null = null
	private dx = 0
	private dy = 0
	private perforations = 0

	private readonly host = resolve(INode) as HTMLElement
	private readonly animation = resolve(IAnimationPreference)

	/** The stub stays, the rest of the ticket is pulled away. */
	public tear(): void {
		if (this.leaving || this.under || this.locked) return
		this.leaving = this.isTorn = true
		this.start = null
		this.seal.setAttribute('data-shown', '')
		this.send('ticket-torn')
	}

	/** The whole ticket is thrown away. */
	public toss(): void {
		if (this.leaving || this.under || this.locked) return
		this.leaving = true
		this.start = null
		this.send('ticket-tossed')
	}

	/**
	 * Plays the movement of a torn or thrown ticket. Aurelia removes the DOM
	 * once the returned promise settles (docs.aurelia.io
	 * developer-guides/animation/animation, "Return animation promises from
	 * attaching and detaching").
	 */
	public detaching(): Promise<void> | undefined {
		if (!this.leaving) return
		const animations = this.isTorn ? this.pullAway() : [this.throwAway()]
		const done = Promise.all(
			animations.map((a) => a.finished.catch(() => {})),
		).then(() => {})
		this.send('ticket-leaving', { done })
		return done
	}

	private pullAway(): Animation[] {
		const from = this.body.style.transform || 'none'
		this.card.style.transform = ''
		const body = this.body.animate(
			[
				{ transform: from },
				{ transform: 'translate(150%, -60px) rotate(30deg)' },
			],
			{
				duration: this.duration(TEAR_MS),
				easing: 'cubic-bezier(0.4, 0, 0.9, 0.6)',
				fill: 'forwards',
			},
		)
		return [body, this.flyStub()]
	}

	private throwAway(): Animation {
		return this.card.animate(
			[
				{ transform: this.card.style.transform || 'none' },
				{ transform: `translate(-150%, ${this.dy}px) rotate(-28deg)` },
			],
			{ duration: this.duration(TOSS_MS), easing: 'ease-in', fill: 'forwards' },
		)
	}

	private flyStub(): Animation {
		const from = this.stub.getBoundingClientRect()
		const to = this.stubTarget?.getBoundingClientRect()
		const scale = this.scale()
		const end = to
			? `translate(${(to.left + to.width / 2 - from.left - from.width / 2) / scale}px, ${(to.top + to.height / 2 - from.top - from.height / 2) / scale}px) scale(${to.width / from.width}, ${to.height / from.height}) rotate(-3deg)`
			: 'none'
		return this.stub.animate([{ transform: 'none' }, { transform: end }], {
			duration: this.duration(TEAR_MS),
			delay: this.duration(TEAR_MS / 2),
			easing: 'cubic-bezier(0.5, -0.2, 0.3, 1.1)',
			fill: 'forwards',
		})
	}

	public onPointerDown(event: PointerEvent): void {
		if (this.leaving || this.under || this.locked || !event.isPrimary) return
		this.start = {
			x: event.clientX,
			y: event.clientY,
			time: event.timeStamp,
			onStub: this.stub.contains(event.target as Node),
		}
		this.dx = this.dy = 0
		this.card.removeAttribute('data-settling')
		this.card.setPointerCapture(event.pointerId)
	}

	public onPointerMove(event: PointerEvent): void {
		if (!this.start || this.leaving) return
		const scale = this.scale()
		this.dx = (event.clientX - this.start.x) / scale
		this.dy = (event.clientY - this.start.y) / scale
		if (this.dx < 0) {
			this.body.style.transform = ''
			this.card.style.transform = `translate(${this.dx}px, ${this.dy * 0.4}px) rotate(${this.dx / 20}deg)`
			this.skip.style.opacity = String(Math.min(1, -this.dx / 90))
			return
		}
		this.skip.style.opacity = ''
		const pulled = Math.min(1, this.dx / (this.card.offsetWidth * TEAR_AT))
		// The perforation gives way from the left: the far end holds last.
		this.card.style.transform = `translateX(${this.dx * 0.12}px)`
		this.body.style.transform = `translate(${pulled * 10}px, ${-pulled * 4}px) rotate(${pulled * 9}deg)`
		const given = Math.floor(pulled * PERFORATIONS)
		if (given > this.perforations) {
			this.perforations = given
			this.send('ticket-perforation')
		}
		if (pulled >= 1) this.tear()
	}

	public onPointerUp(event: PointerEvent): void {
		const start = this.start
		if (!start || this.leaving) return
		this.start = null
		const fast =
			Math.abs(this.dx) / Math.max(1, event.timeStamp - start.time) >
			FLICK_SPEED
		const released = event.type === 'pointerup'
		if (
			released &&
			(this.dx < -this.card.offsetWidth * TOSS_AT ||
				(fast && this.dx < -FLICK_TOSS_PX))
		) {
			this.toss()
			return
		}
		if (released && fast && this.dx > FLICK_TEAR_PX) {
			this.tear()
			return
		}
		if (released && start.onStub && Math.hypot(this.dx, this.dy) < TAP_PX) {
			this.tear()
			return
		}
		this.card.setAttribute('data-settling', '')
		this.card.style.transform = ''
		this.body.style.transform = ''
		this.skip.style.opacity = ''
		this.perforations = 0
		this.dx = this.dy = 0
	}

	public onKeyDown(event: KeyboardEvent): boolean {
		if (event.key === 'ArrowRight') this.tear()
		else if (event.key === 'ArrowLeft') this.toss()
		else return true
		return false
	}

	/** Screen pixels per layout pixel: the parent scales the whole ticket. */
	private scale(): number {
		const width = this.host.offsetWidth
		return width ? this.host.getBoundingClientRect().width / width : 1
	}

	private duration(ms: number): number {
		return this.animation.reducedMotion ? 0 : ms
	}

	private send(type: string, detail?: unknown): void {
		this.host.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }))
	}
}
