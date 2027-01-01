import { tasksSettled } from '@aurelia/runtime'
import {
	bindable,
	ILogger,
	INode,
	queueTask,
	resolve,
	shadowCSS,
	useShadowDOM,
	watch,
} from 'aurelia'

import { artistHue as hashArtistHue } from '../../adapter/view/artist-colors'
import type { Artist } from '../../entities/artist'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { Events } from '../../services/analytics-events'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { MAX_BUBBLES } from '../../services/bubble-invariants'
import { IHapticService } from '../../services/haptic-service'
import { AbsorptionAnimator } from './absorption-animator'
import {
	entranceDelays,
	type EntranceFrame,
	startEntrance,
} from './bubble-entrance'
import {
	applyEntrance,
	type BubbleArtistParams,
	BubblePhysics,
	GHOST_OPACITY,
	type PhysicsBubble,
	randomSpawnPoint,
} from './bubble-physics'
import { BubbleSprites, type Sprite } from './bubble-sprites'
import { driftOffset, keptInField, stretch } from './drift'
import { type FieldLayout, fieldLayout } from './field-layout'
import { FrameTimings } from './frame-timings'
import { OrbRenderer } from './orb-renderer'
import {
	LABEL_OPACITY_THRESHOLD,
	type RevealFrame,
	RevealMarks,
} from './reveal-marks'
import { paintBubbleBody, paintGhostBody } from './sprite-paint'
import { TapEffects } from './tap-effects'

/** A size in CSS px. */
interface ElementSize {
	width: number
	height: number
}

/**
 * What the canvas measured of the bubble field, sent in a `field-measured`
 * event on every layout: how many of the field's leading members it shows.
 */
export interface FieldMeasured {
	displayCount: number
}

/** The button of one artist bubble on the screen, inside the canvas. */
export interface BubbleButton {
	/** The artist's id. */
	id: string
	/** The artist's whole name, the button's accessible name. */
	name: string
}

/** What `renderBubble` put on screen for one bubble. */
type Drawn = 'nothing' | 'body' | 'body-and-name'

@useShadowDOM()
export class ArtistBubbles {
	static dependencies = [
		shadowCSS(`
			:host {
				display: block;
				width: 100%;
				height: 100%;
			}

			canvas {
				position: absolute;
				inset: 0;
				width: 100%;
				height: 100%;
				touch-action: manipulation;
			}
		`),
	]
	// The user's TOTAL follow count, bound from the route. Retained for the route
	// contract, but it intentionally does NOT drive the orb: the orb's activation is
	// gesture-driven (see `activationLevel`), so a returning user who already follows
	// N artists still enters Discovery with a dormant orb.
	@bindable public followedCount = 0
	@bindable public artists: Artist[] = []
	// Spawn-origin hints for a tap top-up (bound from the field owner). Read in
	// `artistsChanged` so newly-added ids pop outward from the tap point. Bound
	// alongside `artists`; the owner publishes it BEFORE the field so it is
	// current when `artistsChanged` fires.
	@bindable public placements: ReadonlyMap<string, { x: number; y: number }> =
		new Map()
	/**
	 * Whether the page keeps a band at the field's bottom edge clear for a
	 * control of its own (it then sets `--bubble-floor-clearance`; Discovery's
	 * swap tile). The element keeps its size when the control appears or goes,
	 * so a change, not a resize, tells the canvas to read the clearance again
	 * and move the floor.
	 */
	@bindable public floorBand = false
	/**
	 * Whether this is the field's first display on the visit: its bubbles then
	 * bleed in, also the artists that were loaded before this canvas attached.
	 * False for a cached field painted again on re-entry.
	 */
	@bindable public firstDisplay = false

	private readonly element = resolve(INode) as HTMLElement
	private canvas!: HTMLCanvasElement
	private ctx!: CanvasRenderingContext2D
	private animFrameId = 0
	private lastTime = 0
	private paused = false

	private physics = new BubblePhysics()
	// False until the physics engine is loaded and initialized. Until then the
	// canvas draws the cold visit's ghosts as static placeholders, so the first
	// bubbles do not wait for the engine.
	private physicsReady = false
	private placeholders: PhysicsBubble[] = []
	// Whether this visit has drawn its first field. The first one bleeds in;
	// a cached field painted on re-entry, and bubbles that join a field already
	// on screen, do not.
	private fieldDrawn = false
	// Whether that first field bled in. Noted before a frame advances the
	// entrances, since a long frame can end them before anything is drawn.
	private bledIn = false
	private orbRenderer = new OrbRenderer()
	private absorptionAnimator = new AbsorptionAnimator()
	private tapEffects = new TapEffects()
	// Cold-load reveal milestones; a fresh component per mount starts a fresh set.
	private revealMarks = new RevealMarks()
	// Each bubble's body and name, painted once and pasted every frame.
	private readonly sprites = new BubbleSprites()
	// Frame intervals of this visit, sent once as `perf.discovery_frames`.
	private readonly frameTimings = new FrameTimings()
	// The next frame follows a (re)start of the loop: its interval is not a frame.
	private loopRestarted = true
	// Seconds of drift. It adds up only while the frame loop runs, so a pause
	// (search, the Concerts view, a hidden page) leaves no jump.
	private driftClock = 0
	// The timer of `audio.prepare()`; null until the first field is in place.
	private audioTimer: number | null = null
	// Releases the hold on creating the audio context; null when not held.
	private releaseAudioHold: (() => void) | null = null
	// Device pixels per CSS px the canvas renders at.
	private dpr = 1
	// The canvas size in CSS px, read on layout only (never per frame).
	private viewWidth = 0
	private viewHeight = 0

	private readonly audio = resolve(IAudioEngine)
	private readonly animation = resolve(IAnimationPreference)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly haptic = resolve(IHapticService)
	private readonly logger = resolve(ILogger).scopeTo('ArtistBubbles')
	// One-shot observer that waits for a non-zero layout size before the first
	// physics init/paint when the element attaches at 0×0 (SPA re-entry).
	private sizeObserver: ResizeObserver | null = null
	/** The field's layout for its current size (see `fieldLayout`). */
	private layout: FieldLayout = {
		floorY: 0,
		displayCount: MAX_BUBBLES,
		maxOrbRadius: 0,
	}
	/** Re-lays the canvas out whenever the element's size changes. */
	private layoutObserver: ResizeObserver | null = null
	// Resolver for the size-wait promise, so `detaching()` can settle it (avoids a
	// forever-pending `attached()` when detached while still 0×0).
	private sizeResolve: (() => void) | null = null
	// Set in `detaching` so a still-pending `initWhenSized` bails after the wait.
	private detached = false

	/**
	 * A button for each artist bubble on the screen, in the canvas's fallback
	 * content: what assistive technology and the keyboard get of the field.
	 */
	public buttons: BubbleButton[] = []
	/** The artist whose button has the focus; its bubble has the ring. */
	private focusedId: string | null = null
	private isProcessing = false

	// Orb stage level derived from genuine follow gestures completed this session.
	// Starts at 0 (dormant) on entry and increments once per follow absorption, so
	// the orb activates ONLY in response to a real follow — never from the bound
	// total count or its non-gesture changes. Reset to 0 on every re-entry because a
	// fresh component (and renderer) is created per Discovery mount.
	private activationLevel = 0

	// Per-artist hue memo: hue is a pure function of the artist, so compute it
	// once (keyed by id, falling back to name) instead of re-hashing the name on
	// every render frame per bubble. Survives the ghost→real reference swap.
	private readonly hueByArtist = new Map<string, number>()

	// Performance monitoring
	private frameTimes: number[] = []
	private qualityScale = 1.0 // 1.0 = full, 0.5 = reduced

	public constructor() {
		// The absorbing bubble pastes its own name sprite, scaled, instead of
		// laying its name out again at a new size every frame.
		this.absorptionAnimator.drawLabel = (name, x, y, radius, scale) => {
			const sprite = this.sprites.label(name, radius)
			if (sprite) this.drawSprite(sprite, x, y, scale)
		}
	}

	public get bubbleCount(): number {
		return this.physics.bubbleCount
	}

	public get canvasRect(): { width: number; height: number } {
		const rect = this.element.getBoundingClientRect()
		return { width: rect.width, height: rect.height }
	}

	/**
	 * Apply orb stage `level`: set the renderer's eased stage targets and mirror the
	 * derived comet-trail flag. Silent — no celebration. The bubbles' floor does
	 * not move: a grown orb passes behind the bubbles.
	 *
	 * The orb's activation is GESTURE-DRIVEN: `level` is `activationLevel` (the count
	 * of genuine follow gestures completed this Discovery session), NOT the bound
	 * total `followedCount`. The orb therefore enters dormant (level 0) regardless of
	 * how many artists the user already follows, and grows one stage per real follow
	 * absorption — so it never reads as "activated" before a genuine follow (the
	 * bound total-count changes from hydration/migration/unfollow/rollback do not
	 * move the orb at all).
	 */
	private applyLevel(level: number): void {
		this.orbRenderer.applyLevel(level)
		const sp = this.orbRenderer.getStageParams()
		this.absorptionAnimator.cometTrailEnabled = sp.cometTrailEnabled
	}

	public artistsChanged(newVal: Artist[]): void {
		// Not attached, or physics not ready yet: attached() syncs the field once
		// the engine is up.
		if (!this.ctx || !this.physicsReady) return
		const shown = newVal.slice(0, this.layout.displayCount)
		const real = shown.filter((a) => !a.isGhost)
		// An all-ghost field is the cold-visit placeholder: paint it as is.
		if (real.length === 0 && shown.length > 0) {
			this.physics.addBubbles(
				shown.map((a) => toBubbleParams(a)),
				{ entrance: !this.fieldDrawn },
			)
			this.fieldDrawn = true
			this.requestFieldSprites()
			this.syncButtons()
			return
		}
		// Reconcile the rendered bodies to the field's real members: the physics
		// layer keeps matching bodies, fades out stale ones, and adds new ones in
		// ghost slots first (so bubbles stay where they are), capping only against
		// live bodies. While the field still holds ghosts (a progressive reveal),
		// leftover ghost bodies are kept for the artists still to come.
		const dropped = this.physics.reconcile(
			real.map((a) => toBubbleParams(a)),
			{
				placements: this.placements,
				keepGhosts: real.length < shown.length,
				entrance: !this.fieldDrawn,
			},
		)
		this.fieldDrawn = true
		this.warnDropped(dropped)
		this.requestFieldSprites()
		this.syncButtons()
	}

	/**
	 * Bring the buttons in step with the artist bubbles on the screen: called
	 * when a bubble is added or leaves, never per frame. When the focused
	 * bubble is no longer shown, the focus moves to the next button still shown,
	 * or to the first.
	 */
	private syncButtons(): void {
		const next = this.physics
			.getBubbles()
			.filter((b) => !b.artist.isGhost && !b.isFadingOut)
			.map((b) => ({ id: b.artist.id, name: b.artist.name }))
		const previous = this.buttons
		const unchanged =
			next.length === previous.length &&
			next.every(
				(b, i) => b.id === previous[i].id && b.name === previous[i].name,
			)
		if (unchanged) return

		const focused = this.focusedId
		if (focused === null || next.some((b) => b.id === focused)) {
			this.buttons = next
			return
		}
		const shown = new Set(next.map((b) => b.id))
		const at = previous.findIndex((b) => b.id === focused)
		const target = (
			previous.slice(at + 1).find((b) => shown.has(b.id)) ?? next[0]
		)?.id
		// Move the focus while the old buttons still stand: once the focused one
		// is removed, the focus is on the page.
		const moved = target !== undefined && this.focusButton(target)
		this.buttons = next
		if (moved) return
		this.focusedId = null
		// A button that is new has no element yet.
		if (target !== undefined) {
			void tasksSettled().then(() => this.focusButton(target))
		}
	}

	/** Focus the button of artist `id`; whether it has an element. */
	private focusButton(id: string): boolean {
		const button = Array.from(
			this.canvas.querySelectorAll<HTMLButtonElement>('button'),
		).find((b) => b.dataset.artistId === id)
		button?.focus({ preventScroll: true })
		return button !== undefined
	}

	/**
	 * A button's click, from the keyboard or from assistive technology: what a
	 * tap on its bubble does, at the place where the bubble is shown.
	 */
	public pressButton(id: string): void {
		const bubble = this.physics
			.getBubbles()
			.find((b) => b.artist.id === id && !b.isFadingOut)
		if (bubble) this.selectBubble(bubble)
	}

	/**
	 * Physics refused `dropped` artists at its 50-body ceiling, on a reconcile
	 * or when a tap-origin spawn left its queue. The field owner keeps the
	 * field within capacity, so this means an upstream cap failed.
	 */
	private warnDropped(dropped: number): void {
		if (dropped <= 0) return
		this.logger.warn(
			'Bubble reconcile hit the hard capacity ceiling; some artists were not rendered',
			{ dropped },
		)
	}

	/**
	 * Ask for the sprites of every bubble on the field or queued to enter it,
	 * so they are painted before the bubbles need them. With a worker they are
	 * sent at once; on the main thread the frames paint a few at a time.
	 */
	private requestFieldSprites(): void {
		const want = (artist: Artist, radius: number) => {
			if (artist.isGhost) {
				this.sprites.ghost(radius)
				return
			}
			this.sprites.body(radius, this.artistHue(artist))
			this.sprites.label(artist.name, radius)
		}
		for (const b of this.physics.getBubbles()) want(b.artist, b.radius)
		for (const p of this.physics.pendingSpawnParams()) want(p.artist, p.radius)
		if (this.sprites.offMainThread) this.sprites.flush()
	}

	public async attached(): Promise<void> {
		this.detached = false
		const ctx = this.canvas.getContext('2d')
		if (!ctx) {
			this.logger.error('Failed to get 2D context')
			return
		}
		this.ctx = ctx
		// Start the sprite worker now, so its module has loaded by the time the
		// artists arrive.
		this.sprites.start()
		document.addEventListener('visibilitychange', this.onVisibilityChange)

		// Honor prefers-reduced-motion for the visual micro-interactions only;
		// audio is gated solely by the SE setting / device mute switch. React to
		// live OS changes so the user need not reload to take effect.
		this.applyReducedMotion(this.animation.reducedMotion)

		this.canvas.addEventListener('pointerdown', this.onPointerDown)
		this.canvas.addEventListener('touchend', this.onTouchEnd, {
			passive: false,
		})
		this.canvas.addEventListener('focusin', this.onFocusIn)
		this.canvas.addEventListener('focusout', this.onFocusOut)

		// On SPA re-entry the element can still be 0×0 at `attached()`; `resize()`
		// would then skip `physics.init()`, and painting into an uninitialized
		// physics layer produced bodyless bubbles (render crash, empty canvas).
		// Wait for a real layout size before initializing + the first paint.
		const size = await this.waitForSize()
		if (this.detached) return // detached while waiting for layout
		// The size read while waiting: reading it again here would force a second
		// layout, since the rest of the route attaches in between.
		const { width, height } = this.sizeCanvas(size)

		// A cold visit's ghosts are drawn at once as static placeholders, and the
		// frame loop starts now: the first bubbles need no physics engine.
		const ghosts = this.artists
			.slice(0, this.layout.displayCount)
			.filter((a) => a.isGhost)
		const reduced = this.animation.reducedMotion
		const delays = entranceDelays(ghosts.length, reduced)
		this.placeholders = ghosts.map((a, i) =>
			placeholderBubble(a, width, this.layout.floorY, delays[i]),
		)
		// Before the first frame, so that no tap on the entrance gets in ahead.
		this.syncAudioHold()
		// A cached field of artists (re-entry) is painted in place. Anything else
		// drawn first on the visit bleeds in: the ghosts, and the artists that the
		// start-up load brought before this canvas attached.
		this.fieldDrawn = !this.firstDisplay && this.artists.some((a) => !a.isGhost)
		this.lastTime = performance.now()
		this.loopRestarted = true
		this.animFrameId = requestAnimationFrame(this.loop)

		await this.initPhysics(width, height)
		if (this.detached) return
		// Follow the element's own size from now on, not the window's: the field
		// changes height when something above it changes (the page header
		// appearing, search mode), and the orb at its bottom must stay in view.
		this.layoutObserver = new ResizeObserver(this.onResize)
		this.layoutObserver.observe(this.element)
		// Seed the orb DORMANT on entry (stage 0) regardless of the user's total
		// follow count — the orb must not read as "activated" before a genuine follow
		// this session. It grows only via `onAbsorbComplete` (a real follow gesture).
		this.applyLevel(this.activationLevel)
		// Physics takes over: the placeholders become ghost bodies where they are
		// drawn, then the field is synced (real artists reveal into ghost slots).
		this.physics.addBubbles(
			this.placeholders.map((b) => ({
				artist: b.artist,
				radius: b.radius,
				position: b.body.position,
				entrance: b.entrance,
			})),
		)
		this.placeholders = []
		this.physicsReady = true
		const shown = this.artists.slice(0, this.layout.displayCount)
		if (shown.some((a) => !a.isGhost)) {
			this.artistsChanged(this.artists)
		} else if (shown.length === 0) {
			// The load failed while the engine loaded: its ghosts leave. The first
			// field of the visit is still to come.
			this.physics.reconcile([])
		} else {
			// Ghosts that arrived while the engine loaded are the first field of the
			// visit when none was drawn before.
			this.physics.addBubbles(
				shown.map((a) => toBubbleParams(a)),
				{ entrance: !this.fieldDrawn },
			)
			if (shown.length > 0) this.fieldDrawn = true
			this.requestFieldSprites()
		}
	}

	/**
	 * Keep the audio context from being created while the first field bleeds
	 * in: a tap then is silent rather than stopping the entrance. A paused field
	 * does not move, so it holds nothing.
	 */
	private syncAudioHold(): void {
		if (
			!this.paused &&
			this.shownBubbles().some((b) => b.entrance !== undefined)
		) {
			this.releaseAudioHold ??= this.audio.holdCreation()
		} else {
			this.endAudioHold()
		}
	}

	private endAudioHold(): void {
		this.releaseAudioHold?.()
		this.releaseAudioHold = null
	}

	/**
	 * Build the audio graph once, a moment after the first field is in place, so
	 * that neither the entrance nor (usually) the first tap pays for it. The
	 * browser holds the main thread until the audio device answers: 214 ms on a
	 * Windows Chrome that had played no sound yet (2026-12-29). No way to create
	 * the context avoids that wait, so it goes where only the slow drift moves.
	 * The context stays suspended until the tap's `unlock()`. A fan who tapped
	 * before this already has it, from that first tap.
	 */
	private scheduleAudioPrepare(): void {
		if (this.audioTimer !== null) return
		const shown = this.shownBubbles()
		if (shown.length === 0 || shown.some((b) => b.entrance)) return
		this.audioTimer = window.setTimeout(
			() => this.audio.prepare(),
			AUDIO_PREPARE_DELAY_MS,
		)
	}

	/** Hiding the page ends the visit's frame measurement. */
	private readonly onVisibilityChange = (): void => {
		if (document.visibilityState === 'hidden') this.endFrameMeasurement()
	}

	/**
	 * End this visit's frame measurement and send its frame timings, once per
	 * visit and only when enough frames were measured. Called when the fan
	 * leaves Discovery, hides the page, or switches to the Concerts view.
	 */
	public endFrameMeasurement(): void {
		const summary = this.frameTimings.finish()
		if (!summary) return
		this.analytics.capture(Events.DiscoveryFrames, {
			...summary,
			bubbles: this.physics.bubbleCount,
			names_off_main_thread: this.sprites.offMainThread,
		})
	}

	/**
	 * Resolve with the host element's size once it is non-zero. Immediate when
	 * already laid out; otherwise a one-shot `ResizeObserver` waits for the first
	 * non-zero size (SPA route-enter before layout). Resolves with a zero size
	 * when `detaching()` settles the wait.
	 */
	private async waitForSize(): Promise<ElementSize> {
		const rect = this.element.getBoundingClientRect()
		if (rect.width > 0 && rect.height > 0) {
			return { width: rect.width, height: rect.height }
		}
		let size: ElementSize = { width: 0, height: 0 }
		await new Promise<void>((resolve) => {
			// Capture the resolver so `detaching()` can settle this wait too —
			// otherwise a detach while still 0×0 would leave the promise (and the
			// component it closes over) pending forever, and the `detached` guard
			// below would be unreachable.
			this.sizeResolve = resolve
			this.sizeObserver = new ResizeObserver(() => {
				const r = this.element.getBoundingClientRect()
				if (r.width > 0 && r.height > 0) {
					size = { width: r.width, height: r.height }
					this.settleSizeWait()
				}
			})
			this.sizeObserver.observe(this.element)
		})
		return size
	}

	/** Stop the size wait: disconnect the observer and resolve the pending promise. */
	private settleSizeWait(): void {
		this.sizeObserver?.disconnect()
		this.sizeObserver = null
		this.sizeResolve?.()
		this.sizeResolve = null
	}

	public detaching(): void {
		this.endFrameMeasurement()
		this.detached = true
		this.settleSizeWait()
		cancelAnimationFrame(this.animFrameId)
		if (this.audioTimer !== null) window.clearTimeout(this.audioTimer)
		// Before `suspend()` below, which then also covers a context created here.
		this.endAudioHold()
		document.removeEventListener('visibilitychange', this.onVisibilityChange)
		this.sprites.stop()
		this.layoutObserver?.disconnect()
		this.layoutObserver = null
		window.clearTimeout(this.resizeTimeout)
		this.canvas.removeEventListener('pointerdown', this.onPointerDown)
		this.canvas.removeEventListener('touchend', this.onTouchEnd)
		this.canvas.removeEventListener('focusin', this.onFocusIn)
		this.canvas.removeEventListener('focusout', this.onFocusOut)
		this.physics.destroy()
		// Release the audio hardware on route deactivation; the next tap
		// re-unlocks the context within that gesture.
		this.audio.suspend()
	}

	@watch((vm: ArtistBubbles) => vm.animation.reducedMotion)
	public reducedMotionChanged(reduced: boolean): void {
		this.applyReducedMotion(reduced)
	}

	/** Apply the reduced-motion preference to the visual micro-interactions. */
	private applyReducedMotion(reduced: boolean): void {
		this.orbRenderer.reducedMotion = reduced
		this.physics.reducedMotion = reduced
		this.tapEffects.reducedMotion = reduced
		this.absorptionAnimator.elastic = !reduced
		this.absorptionAnimator.reducedMotion = reduced
	}

	/**
	 * Immediate tap feedback shared by direct taps and search-triggered follows:
	 * unlock the audio context (within the gesture), play the tap tone, and pulse
	 * the haptic. Keeps the two entry points feeling identical.
	 */
	private emitTapFeedback(hue: number): void {
		this.audio.unlock()
		this.audio.playTap(hue)
		this.haptic.tap()
	}

	public pause(): void {
		if (this.paused) return
		this.paused = true
		cancelAnimationFrame(this.animFrameId)
		this.frameTimings.cutEntrance()
		this.endAudioHold()
		this.logger.info('Physics paused')
	}

	public resume(): void {
		if (!this.paused) return
		this.paused = false
		this.lastTime = performance.now()
		this.loopRestarted = true
		this.animFrameId = requestAnimationFrame(this.loop)
		this.logger.info('Physics resumed')
	}

	/**
	 * Spawn a bubble for a search-followed artist and absorb it into the orb.
	 * Defers the canvas read until the element is visible via
	 * `requestAnimationFrame` so a follow-absorb never reads a `0×0` canvas and
	 * spawns at `(0,0)` (the search→bubble view transition may not have laid out
	 * the canvas yet). Membership is handled separately by the field owner
	 * (`store.remove`) — this is a transient flourish, not a field addition.
	 */
	public spawnAndAbsorbAfterSearch(artist: Artist): void {
		requestAnimationFrame(() => {
			const rect = this.element.getBoundingClientRect()
			if (rect.width === 0 || rect.height === 0) {
				this.logger.warn('Canvas still hidden after rAF, skipping absorption')
				return
			}
			this.spawnAndAbsorb(artist, rect.width / 2, rect.height * 0.17)
		})
	}

	/**
	 * Spawn a temporary bubble and immediately absorb it into the orb.
	 * Used when following an artist from search results.
	 */
	private spawnAndAbsorb(artist: Artist, x: number, y: number): void {
		const id = artist.id
		const name = artist.name
		const radius = 30 + Math.random() * 15
		const hue = this.artistHue(artist)
		// Reuse the same feedback path as a direct tap so search-triggered
		// follows sound and feel identical.
		this.emitTapFeedback(hue)
		this.absorptionAnimator.startAbsorption(
			id,
			name,
			x,
			y,
			this.orbRenderer.orbX,
			this.orbRenderer.orbY,
			radius,
			hue,
			(completedHue) => this.onAbsorbComplete(completedHue),
		)

		this.element.dispatchEvent(
			new CustomEvent('need-more-bubbles', {
				bubbles: true,
				detail: {
					artistId: id,
					artistName: name,
					position: { x, y },
				},
			}),
		)
	}

	private async resize(): Promise<void> {
		const rect = this.element.getBoundingClientRect()
		if (!rect || rect.width === 0 || rect.height === 0) return
		const shownBefore = this.layout.displayCount
		const { width, height } = this.sizeCanvas(rect)
		await this.initPhysics(width, height)
		// A new size shows a new number of the field's members.
		if (this.layout.displayCount !== shownBefore) {
			this.artistsChanged(this.artists)
		}
	}

	protected floorBandChanged(): void {
		if (!this.physicsReady || this.detached) return
		// After this flush, once the page's control is in or out of the DOM and
		// its clearance applies.
		queueTask(() => {
			if (!this.detached) void this.resize()
		})
	}

	/**
	 * Size the canvas backing store and the orb to the element (synchronous; no
	 * physics), so the first frame can be drawn before the engine loads.
	 */
	private sizeCanvas(
		size: ElementSize = this.element.getBoundingClientRect(),
	): ElementSize {
		// Capped at 2: a 3x screen would raster 2.25x the pixels of 2x every
		// frame for bubbles whose edges are soft anyway.
		const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR)
		const rect = size

		this.canvas.width = rect.width * dpr
		this.canvas.height = rect.height * dpr
		this.canvas.style.width = `${rect.width}px`
		this.canvas.style.height = `${rect.height}px`
		this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		// Read here, on layout, so a frame never forces one.
		this.viewWidth = rect.width
		this.viewHeight = rect.height
		this.dpr = dpr
		this.sprites.setDpr(dpr)

		const baseline = this.readBaseline()
		this.layout = fieldLayout(
			rect.width,
			rect.height,
			baseline,
			this.readLength('--bubble-floor-clearance'),
		)
		this.orbRenderer.init(rect.width, rect.height, baseline)
		// Re-apply the current session activation level for the now-known field
		// height, so the orb stays at whatever stage the session's follows have
		// reached (dormant stage 0 until the first follow).
		this.orbRenderer.applyLevel(this.activationLevel)
		const measured: FieldMeasured = {
			displayCount: this.layout.displayCount,
		}
		this.element.dispatchEvent(
			new CustomEvent<FieldMeasured>('field-measured', {
				bubbles: true,
				detail: measured,
			}),
		)
		return { width: rect.width, height: rect.height }
	}

	/**
	 * The orb's baseline above the canvas's bottom edge (`--orb-baseline`, a
	 * registered length, so it reads back in px): the page sets it so the FAB
	 * in the navigation bar's notch covers the orb's bottom edge. A page that
	 * forgot to set it reads the registration's initial 0, which would sink the
	 * orb's lower half under the navigation bar: that is logged as an error,
	 * and the field is still laid out so the page stays usable.
	 */
	private readBaseline(): number {
		const baseline = this.readLength('--orb-baseline')
		if (!(baseline > 0)) {
			this.logger.error(
				'--orb-baseline is not set on the bubble field; the orb sits on its bottom edge',
				{ baseline },
			)
			return 0
		}
		return baseline
	}

	/** A registered length the page sets on the field, in px (0 when unset). */
	private readLength(property: string): number {
		const value = getComputedStyle(this.element).getPropertyValue(property)
		return Number.parseFloat(value) || 0
	}

	/** Load and size the physics engine for a `width` × `height` canvas. */
	private async initPhysics(width: number, height: number): Promise<void> {
		await this.physics.init(width, height, this.layout.floorY)
		this.physics.keepBubblesInside()
	}

	private resizeTimeout = 0
	/** Debounced so a run of size changes re-lays the canvas out once. */
	private readonly onResize = (): void => {
		window.clearTimeout(this.resizeTimeout)
		this.resizeTimeout = window.setTimeout(() => {
			void this.resize()
		}, 150)
	}

	/** The press under way hit a bubble, so it has already done its work. */
	private pressHitBubble = false

	private readonly onPointerDown = (e: PointerEvent): void => {
		// Assistive technology may press a button with pointer events of its own,
		// which carry no place on the field: the button's click answers them.
		if (e.target instanceof HTMLButtonElement) return
		const rect = this.canvas.getBoundingClientRect()
		this.pressHitBubble = this.handleInteraction(
			e.clientX - rect.left,
			e.clientY - rect.top,
		)
	}

	/**
	 * A bubble answers the press, not the click. After a touch the browser still
	 * sends a `click` to whatever is under the finger by then: a sheet the tap
	 * opened (the follow limit), whose dimmed area closed it again at once.
	 * Canceling `touchend` stops that click.
	 */
	private readonly onTouchEnd = (e: TouchEvent): void => {
		if (this.pressHitBubble && e.cancelable) e.preventDefault()
		this.pressHitBubble = false
	}

	private readonly onFocusIn = (e: FocusEvent): void => {
		const id = (e.target as HTMLElement).dataset?.artistId
		if (id) this.focusedId = id
	}

	private readonly onFocusOut = (e: FocusEvent): void => {
		if (!this.canvas.contains(e.relatedTarget as Node | null)) {
			this.focusedId = null
		}
	}

	/** Act on a press at the canvas point; whether it hit a bubble. */
	private handleInteraction(x: number, y: number): boolean {
		const bubble = this.physics.getBubbleAt(x, y, this.shownAt)
		return bubble ? this.selectBubble(bubble) : false
	}

	/** Follow the artist of `bubble`, as a tap on it does. */
	private selectBubble(bubble: PhysicsBubble): boolean {
		if (this.isProcessing) return false
		this.isProcessing = true
		try {
			const pos = this.shownAt(bubble)
			const artist = bubble.artist
			const artistId = artist.id
			const artistName = artist.name
			const hue = this.artistHue(artist)
			const radius = bubble.radius

			// Frame 0: immediate, coincident tap feedback (audio "puryu" + haptic).
			this.emitTapFeedback(hue)

			// Ask the parent first: a listener cancels the tap when no follow can be
			// made (the plan's limit), and the bubble stays in the field.
			const selected = this.element.dispatchEvent(
				new CustomEvent('artist-selected', {
					bubbles: true,
					cancelable: true,
					detail: { artist, position: { x: pos.x, y: pos.y } },
				}),
			)
			if (!selected) return true

			// Remove from physics; the over-inflation holds the bubble's place
			// while it swells, then ruptures: at the peak the bubble bursts (bright
			// ring + color-droplet spray) and absorption into the orb begins.
			this.physics.removeBubble(artistId)
			this.syncButtons()
			this.tapEffects.addPress(pos.x, pos.y, radius, hue, () => {
				this.tapEffects.addRupture(pos.x, pos.y, radius, hue)
				this.absorptionAnimator.spawnBurst(pos.x, pos.y, hue)
				this.absorptionAnimator.startAbsorption(
					artistId,
					artistName,
					pos.x,
					pos.y,
					this.orbRenderer.orbX,
					this.orbRenderer.orbY,
					radius,
					hue,
					(completedHue) => this.onAbsorbComplete(completedHue),
				)
			})

			// Request parent to fetch similar artists and provide new bubbles
			this.element.dispatchEvent(
				new CustomEvent('need-more-bubbles', {
					bubbles: true,
					detail: {
						artistId,
						artistName,
						position: { x: pos.x, y: pos.y },
					},
				}),
			)
			return true
		} finally {
			this.isProcessing = false
		}
	}

	/**
	 * Sole trigger for the orb's activation: a genuine follow gesture's bubble
	 * absorption completing. Advances the orb one stage (session-scoped
	 * `activationLevel`, eased) and fires the unified celebration (pulse/strobe +
	 * color injection + stage-gated shockwave) and the synced landing tone on the
	 * same frame. Because both the growth and the celebration originate here, the orb
	 * activates only on a real follow — never on entry or a non-gesture count change.
	 */
	private onAbsorbComplete(hue: number): void {
		this.activationLevel++
		this.applyLevel(this.activationLevel)
		this.orbRenderer.celebrate(hue)
		this.audio.playLanding(hue)
	}

	private readonly loop = (time: number): void => {
		const elapsed = time - this.lastTime
		const delta = Math.min(elapsed, 32) // Cap at ~30fps min to prevent physics explosions on tab-switch/GC pauses
		this.lastTime = time
		this.driftClock += Math.max(0, delta) / 1000
		// The first frame after a (re)start measures the wait for it, not a frame.
		if (this.loopRestarted) this.loopRestarted = false
		else this.frameTimings.record(elapsed)

		this.monitorPerformance(delta)

		this.bledIn ||= this.shownBubbles().some((b) => b.entrance !== undefined)
		// Physics steps by the capped delta; the spawn and fade progress follow
		// real elapsed time, so a name fades in on time even when frames are slow.
		const spawning = this.physics.hasPendingSpawns
		this.warnDropped(this.physics.update(delta, elapsed))
		// Bubbles popping out of a tap point join a few per frame.
		if (spawning) this.syncButtons()
		// The placeholders drawn before the engine is up bleed in on the same clock.
		if (!this.physicsReady) {
			for (const b of this.placeholders) {
				if (!b.entrance) continue
				b.entrance.clock += elapsed
				applyEntrance(b, this.animation.reducedMotion)
			}
		}
		this.syncAudioHold()
		this.scheduleAudioPrepare()
		this.orbRenderer.update(delta)
		this.absorptionAnimator.update(delta)
		this.tapEffects.update(delta)

		this.render()
		this.animFrameId = requestAnimationFrame(this.loop)
	}

	private monitorPerformance(delta: number): void {
		this.frameTimes.push(delta)
		if (this.frameTimes.length < 30) return

		const avgDelta =
			this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
		this.frameTimes = []

		const avgFps = 1000 / avgDelta
		if (avgFps < 40 && this.qualityScale > 0.5) {
			this.qualityScale = 0.5
			this.orbRenderer.setParticleScale(this.qualityScale)
			this.logger.info('Reduced quality for performance', { avgFps })
		} else if (avgFps > 55 && this.qualityScale < 1.0) {
			this.qualityScale = 1.0
			this.orbRenderer.setParticleScale(this.qualityScale)
			this.logger.info('Restored full quality', { avgFps })
		}
	}

	/** The bubbles on screen: static placeholders until the physics engine is up. */
	private shownBubbles(): PhysicsBubble[] {
		return this.physicsReady ? this.physics.getBubbles() : this.placeholders
	}

	private render(): void {
		const w = this.viewWidth
		const h = this.viewHeight
		if (w === 0 || h === 0) return

		this.ctx.clearRect(0, 0, w, h)

		// Layer 0: Ground glow (behind everything)
		this.orbRenderer.renderGroundGlow(this.ctx)

		// Layer 1: Light rays (additive blend, behind bubbles)
		this.orbRenderer.renderLightRays(this.ctx)

		// Layer 2-3: Orb body and orbital particles, behind the bubbles: the
		// floor stays put as the orb grows, so a grown orb passes behind the
		// lowest bubbles.
		this.orbRenderer.render(this.ctx)
		this.orbRenderer.renderOrbitals(this.ctx)

		// Layer 4: Bubbles
		const bubbles = this.shownBubbles()
		const counting = !this.revealMarks.done
		const frame: RevealFrame = { drawn: 0, named: 0, live: 0, liveNamed: 0 }
		for (let i = 0; i < bubbles.length; i++) {
			const drawn = this.renderBubble(
				bubbles[i],
				bubbles[i].artist.id === this.focusedId,
			)
			if (drawn !== 'nothing' && this.bledIn) this.frameTimings.startEntrance()
			if (!counting) continue
			const named = drawn === 'body-and-name'
			if (drawn !== 'nothing') frame.drawn++
			if (named) frame.named++
			if (bubbles[i].isFadingOut) continue
			frame.live++
			if (named) frame.liveNamed++
		}
		if (counting) this.reportRevealMarks(frame)

		// Layer 5: Tap ripples + squash-and-stretch press ghosts
		this.tapEffects.render(this.ctx)

		// Layer 6: Burst, comet trails + absorption animations
		this.absorptionAnimator.render(this.ctx)

		// Layer 7: Shockwave rings
		this.orbRenderer.renderShockwaves(this.ctx)

		// Layer 8: Strobe flash (single-frame overlay, self-clearing)
		this.orbRenderer.renderStrobeFlash(this.ctx)

		// The sprites this frame asked for: to the worker, or a few painted here.
		this.sprites.flush()
	}

	/**
	 * Record each cold-load reveal milestone reached this frame as a
	 * `discovery:<mark>` performance mark and report it to the route through a
	 * `reveal-mark` event carrying the mark's time (ms since `timeOrigin`).
	 */
	private reportRevealMarks(frame: RevealFrame): void {
		for (const mark of this.revealMarks.observe(frame)) {
			const time = performance.mark(`discovery:${mark}`).startTime
			this.element.dispatchEvent(
				new CustomEvent('reveal-mark', {
					bubbles: true,
					detail: { mark, time },
				}),
			)
		}
	}

	/**
	 * Where a bubble is shown: its body's place, lower while it bleeds in, and
	 * drifting around that place while Animation is on (route/discovery
	 * "Bubbles at rest drift"). The renderer, the hit test, the keyboard, the
	 * events and the tap's effects all read this; the body itself never moves
	 * for it.
	 */
	private readonly shownAt = (
		bubble: PhysicsBubble,
	): { x: number; y: number } => {
		const { x, y } = bubble.body.position
		const rise = bubble.entrance?.frame?.rise ?? 0
		if (!this.animation.enabled) return { x, y: y + rise }
		const { dx, dy } = driftOffset(x, y, this.driftClock)
		const { radius } = bubble
		const { width, height } = this.physics
		return {
			x: keptInField(x, dx, radius, width),
			y: keptInField(y, dy, radius, height) + rise,
		}
	}

	/** Memoized per-artist hue (keyed by id, falling back to name). */
	private artistHue(artist: Artist): number {
		const key = artist.id || artist.name
		const cached = this.hueByArtist.get(key)
		if (cached !== undefined) return cached
		const hue = hashArtistHue(artist.name)
		this.hueByArtist.set(key, hue)
		return hue
	}

	/**
	 * Draw one bubble: its body and name pasted from sprites, scaled during the
	 * spawn. Until its body sprite has been painted, a full-size or entering
	 * bubble has its body drawn directly with the same paint code; a bubble
	 * popping from a tap starts tiny and waits for it. A name is only ever
	 * pasted from its sprite: laying names out and drawing them here stalled
	 * the frames in which a whole field of artists arrived. Returns what
	 * reached the screen.
	 */
	private renderBubble(bubble: PhysicsBubble, focused: boolean): Drawn {
		const { artist, radius, scale, opacity } = bubble
		const { x, y } = this.shownAt(bubble)
		const frame = bubble.entrance?.frame
		const r = radius * scale
		// The body stretches, the name does not. A bubble's radius is its own
		// and stays when a ghost turns into an artist, so it sets the phase.
		const squeeze = this.animation.enabled
			? stretch(this.driftClock, radius)
			: 0

		// The glow comes before the body, so it is drawn while the body is unseen.
		const glowDrawn = frame ? this.drawGlow(bubble, frame, x, y) : false
		// A glow is something on the screen: the first-ghosts mark does not wait
		// for the first body of the bleed-in.
		if (r < 1 || opacity < 0.01) return glowDrawn ? 'body' : 'nothing'

		const ctx = this.ctx
		// A bubble bleeding in is drawn at once, before its sprite is ready, like
		// one at full size: it must not wait for a sprite to be seen.
		const direct = scale >= 1 || bubble.entrance !== undefined

		// Ghost bubbles: translucent placeholder shown during loading — no label.
		if (artist.isGhost) {
			const sprite = this.sprites.ghost(radius)
			if (!sprite && !direct) return 'nothing'
			ctx.save()
			ctx.globalAlpha = opacity * GHOST_OPACITY
			if (sprite) this.drawSprite(sprite, x, y, scale, squeeze)
			else paintGhostBody(ctx, x, y, r)
			ctx.restore()
			return 'body'
		}

		const hue = this.artistHue(artist)
		const bodySprite = this.sprites.body(radius, hue)
		// Asked for together with the body, so the name is not a round trip later.
		const labelSprite = this.sprites.label(artist.name, radius)
		if (!bodySprite && !direct) return 'nothing'

		ctx.save()
		ctx.globalAlpha = opacity

		// The ring of the bubble whose button has the focus.
		if (focused) {
			ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
			ctx.lineWidth = 3
			ctx.setLineDash([4, 4])
			ctx.beginPath()
			ctx.arc(x, y, r + 4, 0, Math.PI * 2)
			ctx.stroke()
			ctx.setLineDash([])
		}

		if (bodySprite) this.drawSprite(bodySprite, x, y, scale, squeeze)
		else paintBubbleBody(ctx, x, y, r, hue)

		let drawn: Drawn = 'body'
		const nameAlpha = labelSprite ? this.nameAlpha(labelSprite, opacity) : 0
		if (labelSprite && nameAlpha > 0) {
			ctx.globalAlpha = nameAlpha
			this.drawSprite(labelSprite, x, y, scale)
			drawn = 'body-and-name'
		}

		ctx.restore()
		return drawn
	}

	/**
	 * How strongly a name shows. It fades in during the second half of its
	 * bubble's spawn, so color fills the bubble before text bleeds through, and
	 * over `NAME_FADE_MS` from the moment its sprite was ready, so a name that
	 * is painted late does not jump in. Under reduced motion only the bubble
	 * counts.
	 */
	private nameAlpha(label: Sprite, opacity: number): number {
		const withBubble = (opacity - LABEL_OPACITY_THRESHOLD) / 0.45
		const sinceReady = this.animation.reducedMotion
			? 1
			: (this.lastTime - label.readyAt) / NAME_FADE_MS
		return Math.max(0, Math.min(1, withBubble, sinceReady))
	}

	/**
	 * The glow of a bubble that is bleeding in, pasted from its baked sprite
	 * with an alpha and a scale (no blur runs per frame). Skipped until the
	 * sprite is painted, and while it has no glow. Returns whether it drew.
	 */
	private drawGlow(
		bubble: PhysicsBubble,
		frame: EntranceFrame,
		x: number,
		y: number,
	): boolean {
		const hue = bubble.artist.isGhost
			? GHOST_HUE
			: this.artistHue(bubble.artist)
		const sprite = this.sprites.glow(bubble.radius, hue)
		// Looked up even while it waits for its turn, so the sprite is requested
		// ahead of the frame that needs it.
		if (!sprite || frame.glow <= 0.01) return false
		const ctx = this.ctx
		ctx.save()
		ctx.globalAlpha = frame.glow
		this.drawSprite(sprite, x, y, frame.glowScale)
		ctx.restore()
		return true
	}

	/**
	 * Paste `sprite` centered on (`x`, `y`), scaled by `scale`, and `squeeze`
	 * wider and lower. At full size and with Animation off it is pasted pixel
	 * for pixel on the device pixel grid (moving it by under half a device
	 * pixel), so it is not resampled and its name stays crisp. A drifting sprite
	 * is pasted where it is: snapped, it would move in steps, and the name
	 * against its body.
	 */
	private drawSprite(
		sprite: Sprite,
		x: number,
		y: number,
		scale: number,
		squeeze = 0,
	): void {
		if (scale === 1 && !this.animation.enabled) {
			const dpr = this.dpr
			this.ctx.drawImage(
				sprite.image,
				Math.round((x - sprite.half) * dpr) / dpr,
				Math.round((y - sprite.half) * dpr) / dpr,
				sprite.size,
				sprite.size,
			)
			return
		}
		const wide = scale * (1 + squeeze)
		const high = scale * (1 - squeeze)
		this.ctx.drawImage(
			sprite.image,
			x - sprite.half * wide,
			y - sprite.half * high,
			sprite.size * wide,
			sprite.size * high,
		)
	}
}

// From the first field being in place to building the audio graph. The names
// that are still fading in are done by then, and a tap this soon is rare.
const AUDIO_PREPARE_DELAY_MS = 1000

// Device pixel ratio the canvas renders at, at most.
const MAX_CANVAS_DPR = 2

// How long a name takes to fade in once its sprite is ready, as long as an
// in-place reveal takes.
const NAME_FADE_MS = 150

/**
 * A ghost drawn before the physics engine is up: a static bubble at a random
 * spawn point, handed to the engine at the same place once it loads.
 */
function placeholderBubble(
	artist: Artist,
	width: number,
	floorY: number,
	delay: number,
): PhysicsBubble {
	const bubble: PhysicsBubble = {
		body: {
			position: randomSpawnPoint(width, floorY),
		} as PhysicsBubble['body'],
		artist,
		radius: 30 + Math.random() * 15,
		scale: 1,
		opacity: 1,
		isSpawning: false,
		spawnProgress: 1,
		isFadingOut: false,
		fadeOutProgress: 0,
		entrance: startEntrance(delay),
	}
	// Unseen until its turn, as the physics bubbles are.
	applyEntrance(bubble, false)
	return bubble
}

/** The glow of a ghost placeholder: the violet of its body. */
const GHOST_HUE = 260

/** Convert an Artist to physics bubble parameters with a random radius. */
function toBubbleParams(artist: Artist): BubbleArtistParams {
	return {
		artist,
		radius: 30 + Math.random() * 15,
	}
}
