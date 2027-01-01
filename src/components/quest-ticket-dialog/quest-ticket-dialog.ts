import { I18N } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { INode, resolve } from 'aurelia'

import type { QuestKind } from '../../entities/quest'
import { lineupYear } from '../../routes/timetable/share/live-lineup'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { IHapticService } from '../../services/haptic-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import {
	questFonts,
	type QuestInks,
	questInks,
	questNumber,
	questPaper,
} from '../quest-ticket/quest-print'
import { move, overSmall, throwBits } from './quest-motion'

/** What the opened push ticket says instead of its offer. */
export type TicketNotice = 'blocked' | 'failed'

/**
 * The opened quest ticket (OpenSpec `global/quest-ticket`): a modal dialog that
 * rises from the small ticket, and that is stamped and torn when its Quest is
 * done. The screen decides what happens; this draws and moves it. It dispatches
 * `quest-action` for the button, `quest-declined` for あとで and `quest-closed`
 * once the ticket is back in its lane.
 */
export class QuestTicketDialog {
	public kind: QuestKind | null = null
	public art = ''
	public notice: TicketNotice | null = null
	public message = ''
	public torn = false
	/** The stamp and tear are playing: nothing on the ticket takes a press. */
	public finishing = false
	public lit = false
	/** The typefaces are here, or cannot be had. */
	public fontsReady = false
	public readonly year = lineupYear()

	public dialog?: HTMLDialogElement
	public dim?: HTMLElement
	public rays?: HTMLElement
	public big?: HTMLElement
	public body?: HTMLElement
	public stub?: HTMLElement
	public seal?: SVGElement
	public messageLine?: HTMLElement
	public go?: HTMLButtonElement

	private readonly host = resolve(INode) as HTMLElement
	private readonly i18n = resolve(I18N)
	private readonly animation = resolve(IAnimationPreference)
	private readonly audio = resolve(IAudioEngine)
	private readonly haptic = resolve(IHapticService)
	private readonly prompts = resolve(IPromptCoordinator)

	private from: HTMLElement | null = null
	/** The ticket is on its way up or down. */
	private moving = false
	/** `showModal` has run and `close` has not. */
	private modal = false
	private skipPause: (() => void) | null = null

	private get still(): boolean {
		return !this.animation.enabled || this.animation.reducedMotion
	}

	public get isOpen(): boolean {
		return this.kind !== null
	}

	public get hookKey(): string {
		if (this.notice === 'blocked') return 'quest.blockedHook'
		return `quest.${this.kind}.hook`
	}

	public get textKey(): string {
		if (this.notice === 'blocked') return 'quest.blockedText'
		if (this.notice === 'failed') return 'quest.failedText'
		return `quest.${this.kind}.text`
	}

	public get buttonKey(): string {
		return this.notice ? 'quest.retry' : `quest.${this.kind}.button`
	}

	public get number(): string {
		return this.kind ? questNumber(this.kind) : ''
	}

	public get inks(): QuestInks | null {
		return this.kind ? questInks(this.kind) : null
	}

	public detaching(): void {
		this.close()
	}

	/**
	 * Lifts the ticket out of its lane, flips it and opens it large. `from` is
	 * the small ticket's paper, or null when it is not on screen.
	 */
	public async open(
		kind: QuestKind,
		from: HTMLElement | null,
		notice: TicketNotice | null = null,
		/** False when it opens only to be stamped: no light crosses it then. */
		light = true,
	): Promise<void> {
		if (this.isOpen) return
		const { questArt } = await import('../quest-ticket/quest-art')
		if (this.isOpen) return
		this.kind = kind
		this.art = questArt(kind, this.year)
		this.notice = notice
		this.message = ''
		this.torn = false
		this.finishing = false
		this.lit = false
		this.from = from
		this.moving = true
		this.prompts.isQuestTicketOpen = true
		// Not waited for: a ticket opened from its lane already has them, and one
		// opened without is readable in the next typeface until they are here.
		void this.prepareFonts(kind)
		await tasksSettled()
		const { dialog, big, dim } = this
		if (!dialog || !big || !dim) return
		dialog.showModal()
		this.modal = true
		this.go?.focus({ preventScroll: true })
		this.audio.playPaper('slide')
		this.haptic.pulse(7)
		void move(
			dim,
			[{ opacity: 0 }, { opacity: 1 }],
			{ duration: 380 },
			this.still,
		)
		const small = from ? overSmall(from, big) : null
		await move(
			big,
			[
				{
					transform: small
						? `${small.shift} rotateY(0deg) rotate(${small.tilt}) ${small.scale}`
						: 'translate3d(0,0,0) rotateY(0deg) scale(.2)',
					easing: 'cubic-bezier(.3,0,.5,1)',
				},
				{
					transform:
						'translate3d(0,-14px,150px) rotateY(205deg) rotate(3deg) scale(.86)',
					offset: 0.52,
					easing: 'cubic-bezier(.2,.6,.2,1)',
				},
				{
					transform:
						'translate3d(0,4px,0) rotateY(366deg) rotate(-.6deg) scale(1.012)',
					offset: 0.84,
					easing: 'ease-out',
				},
				{
					transform: 'translate3d(0,0,0) rotateY(360deg) rotate(0deg) scale(1)',
				},
			],
			{ duration: 820 },
			this.still,
		)
		// Closed on the way up.
		if (this.kind !== kind) return
		this.lit = light
		this.moving = false
	}

	/** Back to its lane, nothing decided. */
	public async settle(): Promise<void> {
		const { kind, big, dim } = this
		if (this.moving || this.finishing || !kind || !big || !dim) return
		this.moving = true
		this.audio.playPaper('slide')
		void move(
			dim,
			[{ opacity: 1 }, { opacity: 0 }],
			{ duration: 360 },
			this.still,
		)
		this.untilt()
		const small = this.from?.isConnected ? overSmall(this.from, big) : null
		await move(
			big,
			[
				{ transform: 'translate3d(0,0,0) rotateY(0deg) scale(1)' },
				{
					transform: small
						? `${small.shift} rotateY(0deg) rotate(${small.tilt}) ${small.scale}`
						: 'translate3d(0,0,0) rotateY(0deg) scale(.2)',
				},
			],
			{ duration: 380, easing: 'cubic-bezier(.4,0,.2,1)' },
			this.still,
		)
		if (this.kind === kind) this.finishClose()
	}

	/** あとで: tossed off the screen. */
	public async decline(): Promise<void> {
		const { kind, big, dim } = this
		if (this.moving || this.finishing || !kind || !big || !dim) return
		this.moving = true
		// Said at once: the dialog may be closed before the toss ends.
		this.dispatch('quest-declined', kind)
		this.audio.playPaper('toss')
		this.haptic.pulse(15)
		void move(
			dim,
			[{ opacity: 1 }, { opacity: 0 }],
			{ duration: 320, delay: 120 },
			this.still,
		)
		this.untilt()
		await move(
			big,
			[
				{ transform: 'none' },
				{ transform: 'translate(-150%,20px) rotate(-28deg)' },
			],
			{ duration: 320, easing: 'ease-in' },
			this.still,
		)
		if (this.kind === kind) this.finishClose()
	}

	public act(): void {
		// Ignored while the ticket moves, as a press on あとで or outside it is.
		if (this.moving || this.finishing || !this.kind) return
		this.dispatch('quest-action', this.kind)
	}

	/** Stamps and tears the open ticket, shows its message and drops the stub. */
	public async finish(): Promise<void> {
		const { kind, dialog, big, body, stub, seal, rays, dim, messageLine } = this
		if (!kind || !dialog || !big || !body || !stub || !seal || !rays) return
		if (!dim || !messageLine) return
		const still = this.still
		const wait = (ms: number): Promise<void> =>
			new Promise((done) => setTimeout(done, still ? 0 : ms))
		// Closed before the end (the screen left, or Escape twice): stop here.
		const gone = (): boolean => this.kind !== kind
		this.finishing = true
		this.notice = null
		this.untilt()
		await wait(320)
		if (gone()) return
		// The stamp comes down.
		await move(
			seal,
			[
				{
					opacity: 0,
					transform: 'translateY(-60px) scale(2.7) rotate(16deg)',
				},
				{ opacity: 1, offset: 0.35 },
				{ opacity: 1, transform: 'none' },
			],
			{ duration: 230, easing: 'cubic-bezier(.6,0,.9,.4)' },
			still,
		)
		if (gone()) return
		this.audio.playPaper('stamp')
		this.haptic.pulse(35)
		if (!still) {
			void move(
				big,
				[
					{ transform: 'none' },
					{
						transform: 'translateY(9px) rotate(.8deg) scale(.985)',
						offset: 0.25,
					},
					{ transform: 'translateY(-3px) rotate(-.3deg)', offset: 0.6 },
					{ transform: 'none' },
				],
				{ duration: 300 },
				still,
			)
			void move(
				rays,
				[
					{ opacity: 0, transform: 'rotate(0) scale(.5)' },
					{ opacity: 0.34, offset: 0.25 },
					{ opacity: 0.24, offset: 0.75 },
					{ opacity: 0, transform: 'rotate(24deg) scale(1.15)' },
				],
				{ duration: 3000, easing: 'ease-out' },
				still,
			)
		}
		await wait(520)
		if (gone()) return
		// The perforation gives way, click by click. Under reduced motion each
		// move jumps to its end: the body is gone and the stub is in the middle.
		if (!still) {
			body.animate(
				[
					{ transform: 'none' },
					{ transform: 'translate(10px,-4px) rotate(9deg)' },
				],
				{ duration: 430, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'both' },
			)
			for (let i = 0; i < 8; i++) {
				this.audio.playPaper('step')
				this.haptic.pulse(7)
				await wait(54)
				if (gone()) return
			}
		}
		this.torn = true
		this.audio.playPaper('rip')
		this.haptic.pulse([35, 15, 55])
		if (!still) throwBits(dialog, stub, questPaper(kind))
		void move(
			body,
			[
				{ transform: 'translate(10px,-4px) rotate(9deg)' },
				{ transform: 'translate(165%,-70px) rotate(34deg)' },
			],
			{ duration: 430, easing: 'cubic-bezier(.4,0,.9,.6)' },
			still,
		)
		this.message = `quest.${kind}.done`
		await tasksSettled()
		if (gone()) return
		void move(
			messageLine,
			[
				{ opacity: 0, transform: 'translateY(26px) scale(.94)' },
				{ opacity: 1, transform: 'none' },
			],
			{ duration: 520, delay: 260, easing: 'cubic-bezier(.05,.7,.1,1)' },
			still,
		)
		const up = -(big.offsetHeight / 2 - 128)
		await move(
			stub,
			[
				{ transform: 'none' },
				{
					transform: `translateY(${up - 14}px) rotate(-4deg) scale(1.05)`,
					offset: 0.7,
				},
				{ transform: `translateY(${up}px) rotate(-2.5deg) scale(1.03)` },
			],
			{ duration: 620, easing: 'cubic-bezier(.2,.7,.2,1)' },
			still,
		)
		if (gone()) return
		// The fan can press to skip the pause; it stays under reduced motion too,
		// so the message can be read.
		await new Promise<void>((done) => {
			const timer = setTimeout(done, 1500)
			this.skipPause = () => {
				clearTimeout(timer)
				done()
			}
		})
		this.skipPause = null
		if (gone()) return
		this.audio.playPaper('toss')
		void move(
			messageLine,
			[{ opacity: 1 }, { opacity: 0 }],
			{ duration: 200 },
			still,
		)
		void move(
			dim,
			[{ opacity: 1 }, { opacity: 0 }],
			{ duration: 420, delay: 120 },
			still,
		)
		await move(
			stub,
			[
				{ transform: `translateY(${up}px) rotate(-2.5deg) scale(1.03)` },
				{
					transform: `translateY(${up - 26}px) rotate(-5deg) scale(1.03)`,
					offset: 0.3,
				},
				{ transform: 'translateY(420px) rotate(19deg) scale(.9)' },
			],
			{ duration: 480, easing: 'ease-in' },
			still,
		)
		if (!gone()) this.finishClose()
	}

	/** A press anywhere while the message holds goes on at once. */
	public onPress(): void {
		this.skipPause?.()
	}

	/** Escape. */
	public onCancel(event: Event): void {
		event.preventDefault()
		if (this.finishing) this.skipPause?.()
		else void this.settle()
	}

	/**
	 * Chromium closes a dialog on a second Escape whatever `cancel` does: take
	 * the ticket back to its lane then.
	 */
	public onClose(): void {
		if (this.modal && !this.dialog?.open) this.finishClose()
	}

	/** The foil and the paper answer the finger. */
	public tilt(event: PointerEvent): void {
		const { big } = this
		if (!big || this.moving || this.finishing || this.still) return
		const x = event.clientX / window.innerWidth - 0.5
		const y = event.clientY / window.innerHeight - 0.5
		for (const animation of big.getAnimations()) animation.cancel()
		big.style.transform = `rotateX(${-y * 9}deg) rotateY(${x * 14}deg)`
		big.style.setProperty('--fx', `${x * 60}%`)
	}

	public untilt(): void {
		const { big } = this
		if (!big) return
		big.style.transform = ''
		big.style.removeProperty('--fx')
	}

	private async prepareFonts(kind: QuestKind): Promise<void> {
		await questFonts(
			this.i18n.tr(this.hookKey, { year: this.year }) +
				this.i18n.tr(`quest.${kind}.done`),
		)
		this.fontsReady = true
	}

	private close(): void {
		if (!this.isOpen) return
		this.skipPause?.()
		for (const animation of this.host.getAnimations({ subtree: true }))
			animation.cancel()
		this.modal = false
		// So a ticket opened next is not taken for lit before it has risen.
		this.lit = false
		this.dialog?.close()
		this.kind = null
		this.from = null
		this.moving = false
		this.prompts.isQuestTicketOpen = false
	}

	private finishClose(): void {
		const kind = this.kind
		if (!kind) return
		this.close()
		this.dispatch('quest-closed', kind)
	}

	private dispatch(type: string, kind: QuestKind): void {
		this.host.dispatchEvent(
			new CustomEvent<QuestKind>(type, { bubbles: true, detail: kind }),
		)
	}
}
