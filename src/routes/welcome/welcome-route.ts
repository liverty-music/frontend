import { I18N } from '@aurelia/i18n'
import {
	IRouter,
	type IRouteViewModel,
	type NavigationInstruction,
	type Params,
	type RouteNode,
} from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import {
	IEventAggregator,
	ILogger,
	INode,
	observable,
	resolve,
	watch,
} from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { ILocalStorage } from '../../adapter/storage/local-storage'
import { takePasskeyReturn } from '../../adapter/storage/passkey-return-storage'
import { artistHue } from '../../adapter/view/artist-colors'
import type { ConcertSheet } from '../../components/concert-sheet/concert-sheet'
import {
	getPreviewArtistIds,
	getPreviewArtistNameMap,
	PREVIEW_MIN_ARTISTS_WITH_CONCERTS,
} from '../../constants/preview-artists'
import type { Artist } from '../../entities/artist'
import type { Concert, DateGroup } from '../../entities/concert'
import type { Hype } from '../../entities/follow'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { animationsFinished } from '../../lib/dom/animations-finished'
import { isFromTodayInJapan } from '../../lib/time-format/time-format'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAuthService } from '../../services/auth-service'
import {
	IConcertStore,
	type ProximityGroup,
} from '../../services/concert-store'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IUserStore } from '../../services/user-store'
import {
	changeLocale,
	currentLanguage,
	SUPPORTED_LANGUAGES,
} from '../../util/change-locale'
import {
	type ChosenFilm,
	IOpeningFilmChoice,
} from './opening/opening-film-choice'

/** Phase of the guided product demo below the hero. */
type DemoPhase = 'notification' | 'timetable'

/** Auto-advance the notification into the timetable if the visitor doesn't tap. */
const DEMO_AUTO_ADVANCE_MS = 5000

/**
 * Wait after the timetable appears before nudging with the coach-mark — a
 * visitor who taps a card on their own within this window never sees it.
 */
const COACH_DELAY_MS = 5000

/**
 * The shares of a screen at which the view observer reports: Screen 1 counts as
 * seen from 0.55, like the demo, and the opening as covering the viewport from
 * 0.99 (a whole box can measure a hair less than 1).
 */
const HERO_SEEN = 0.55
const OPENING_COVERS = 0.99

export class WelcomeRoute implements IRouteViewModel {
	private readonly authService = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly storage = resolve(ILocalStorage)
	private readonly router = resolve(IRouter)
	private readonly logger = resolve(ILogger).scopeTo('WelcomeRoute')
	private readonly animation = resolve(IAnimationPreference)
	private readonly errorBoundary = resolve(IErrorBoundaryService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly concertService = resolve(IConcertStore)
	private readonly host = resolve(INode) as HTMLElement
	private readonly analytics = resolve(IAnalyticsService)
	private readonly filmChoice = resolve(IOpeningFilmChoice)

	public readonly supportedLanguages = SUPPORTED_LANGUAGES

	/** Preview concert data for the timetable demo on the welcome page. */
	@observable public dateGroups: DateGroup[] = []
	/** The `ListByArtists` groups the preview is built from; null before a load. */
	private previewSource: ProximityGroup[] | null = null

	/**
	 * Guided demo phase. Starts on the mock notification (S0); advances to the
	 * interactive timetable (S2) on tap or auto-advance. Bound by `if.bind` in the
	 * template.
	 */
	public demoPhase: DemoPhase = 'notification'

	/** Drives the coach-mark that points at the first concert card once interactive. */
	public coachActive = false

	/** Counts exits of the notification, so a late end is known as stale. */
	private exitGeneration = 0

	/**
	 * Set true when the demo first scrolls into view. Gates the notification's
	 * entrance animation so it plays *as the visitor arrives* — not on mount while
	 * the demo is still below the fold (where it would finish unseen).
	 */
	public demoEntered = false

	/** True while the notification plays its exit animation, before the swap. */
	public demoExiting = false

	/** Bound via `component.ref` — the real detail sheet opened by card taps. */
	public detailSheet?: ConcertSheet

	/** Set by `ref` in the template — the demo section observed for scroll entry. */
	public demoEl?: HTMLElement

	/** The opening fills the viewport, so the ambient background rests behind it. */
	public openingCovers = true

	/** Set by `ref` in the template. */
	public openingEl?: HTMLElement
	public heroEl?: HTMLElement

	/** The opening film of this visit, which the events name. */
	public opening!: ChosenFilm
	private viewObserver: IntersectionObserver | null = null
	private heroViewed = false

	private abortController: AbortController | null = null
	private demoObserver: IntersectionObserver | null = null
	private demoStarted = false
	private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null
	private coachTimer: ReturnType<typeof setTimeout> | null = null

	/**
	 * Active UI language for the language picker's `checked.bind`, projected from
	 * UserStore rather than a local mirror field. Welcome is anonymous-only, so
	 * `currentLanguage` resolves to the reactive `i18nLocale` mirror — always
	 * equal to the active i18n locale. Bound one-way; the radio's `change.trigger`
	 * routes the selection through `selectLanguage` so the single source of truth
	 * stays in UserStore / the active locale.
	 */
	public get currentLocale(): string {
		return this.userStore.currentLanguage
	}

	public loading(_params: Params, next: RouteNode): void {
		this.opening = this.filmChoice.choose(next.queryParams.get('film'))
	}

	public attached(): void {
		this.observeScreens()
		void this.loadPreviewData()
	}

	public detaching(): void {
		this.abortController?.abort()
		this.abortController = null
		this.clearAutoAdvance()
		this.clearCoachTimer()
		this.coachActive = false
		this.exitGeneration++
		this.demoObserver?.disconnect()
		this.demoObserver = null
		this.viewObserver?.disconnect()
		this.viewObserver = null
	}

	/** Follows which screen the visitor sees: the opening or Screen 1. */
	private observeScreens(): void {
		const { openingEl, heroEl } = this
		// `welcome-hero` has no box of its own (display: contents).
		const hero = heroEl?.querySelector('.welcome-hero')
		if (!openingEl || !hero) throw new Error('Welcome has no screens to follow')
		this.viewObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.target === openingEl) {
						this.openingCovers = entry.intersectionRatio >= OPENING_COVERS
					} else if (entry.intersectionRatio >= HERO_SEEN) this.onHeroSeen()
				}
			},
			{ threshold: [HERO_SEEN, OPENING_COVERS] },
		)
		this.viewObserver.observe(openingEl)
		this.viewObserver.observe(hero)
	}

	/** The first time on this visit that Screen 1 comes into view. */
	private onHeroSeen(): void {
		if (this.heroViewed) return
		this.heroViewed = true
		this.analytics.capture(Events.WelcomeHeroViewed, {
			film: this.opening.film,
		})
	}

	/**
	 * The opening film's first picture was drawn. Only an assigned film counts
	 * for the comparison: one the address names says nothing about a visitor.
	 */
	public onFilmSeen(): void {
		if (!this.opening.assigned) return
		const { film } = this.opening
		this.analytics.capture(Events.WelcomeOpeningViewed, {
			film,
			'$feature/welcome-opening-film': film,
		})
	}

	/** The opening film played with its sound for the first time on this visit. */
	public onFilmHeard(): void {
		this.analytics.capture(Events.WelcomeSoundPlayed, {
			film: this.opening.film,
		})
	}

	/**
	 * Fires when `dateGroups` changes (via `@observable`). Once preview data is
	 * available the demo section is stamped by `if.bind`; a microtask lets that
	 * settle before we observe it for scroll entry.
	 */
	protected dateGroupsChanged(): void {
		if (this.dateGroups.length === 0) return
		// The `if.bind` section and its `ref="demoEl"` exist once Aurelia's queue
		// has run; a bare microtask can come before that.
		void tasksSettled().then(() => this.setupDemoTrigger())
	}

	/**
	 * Arm a one-shot IntersectionObserver so the guided demo starts the first time
	 * it scrolls into view. Under reduced motion the demo is presented in its final
	 * interactive state immediately (see `startDemo`).
	 */
	private setupDemoTrigger(): void {
		if (this.demoStarted) return
		const el = this.demoEl
		if (!el) return
		this.demoObserver?.disconnect()
		this.demoObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						this.startDemo()
						this.demoObserver?.disconnect()
						this.demoObserver = null
						break
					}
				}
			},
			{ threshold: 0.55 },
		)
		this.demoObserver.observe(el)
	}

	/**
	 * Begin the guided demo. With motion: hold on the notification (S0) and start
	 * the auto-advance timer. Under reduced motion: skip straight to the
	 * interactive timetable so nothing moves and the end state is immediately usable.
	 */
	private startDemo(): void {
		if (this.demoStarted) return
		this.demoStarted = true
		// Trigger the notification's entrance now that the demo is on screen.
		this.demoEntered = true

		if (this.animation.reducedMotion) {
			this.demoPhase = 'timetable'
			this.activateCoachAfterRender()
			return
		}

		this.autoAdvanceTimer = setTimeout(() => {
			void this.advanceToTimetable()
		}, DEMO_AUTO_ADVANCE_MS)
	}

	/** S0 → S1: the visitor tapped the mock push notification. */
	public onNotificationTap(): void {
		void this.advanceToTimetable()
	}

	/**
	 * Advance from the notification to the interactive timetable. The two are
	 * sequential: the notification plays its exit animation (driven by
	 * `demoExiting`), and only once it has fully dismissed does the timetable
	 * appear (with its own entrance). Under reduced motion the swap is instant.
	 */
	private advanceToTimetable(): void {
		if (this.demoPhase === 'timetable' || this.demoExiting) return
		this.clearAutoAdvance()

		if (this.animation.reducedMotion) {
			this.demoPhase = 'timetable'
			this.activateCoachAfterRender()
			return
		}

		const notification = this.host.querySelector<HTMLElement>(
			'.welcome-demo-notification',
		)
		this.demoExiting = true
		const exit = ++this.exitGeneration
		// The exit starts with the attribute this writes.
		void tasksSettled()
			.then(() => notification && animationsFinished(notification))
			.then(() => {
				if (exit !== this.exitGeneration) return
				this.demoExiting = false
				this.demoPhase = 'timetable'
				this.activateCoachAfterRender()
			})
	}

	/**
	 * After the timetable renders, wait `COACH_DELAY_MS` before showing the
	 * coach-mark: it gives a self-directed visitor time to tap a card first
	 * (which cancels the coach via `onEventSelected`).
	 */
	private activateCoachAfterRender(): void {
		this.clearCoachTimer()
		this.coachTimer = setTimeout(() => {
			this.coachActive = true
		}, COACH_DELAY_MS)
	}

	/** A concert card was activated → open the product's real detail sheet. */
	public onEventSelected(event: CustomEvent<{ event: Concert }>): void {
		this.clearCoachTimer()
		this.coachActive = false
		this.detailSheet?.open(event.detail.event, 'page', false)
	}

	/** Coach-mark tapped: it forwards the tap to the card (which opens the sheet). */
	public onCoachTap(): void {
		this.coachActive = false
	}

	/** Coach-mark light-dismissed by an outside tap. */
	public onCoachDismiss(): void {
		this.coachActive = false
	}

	private clearAutoAdvance(): void {
		if (this.autoAdvanceTimer) {
			clearTimeout(this.autoAdvanceTimer)
			this.autoAdvanceTimer = null
		}
	}

	private clearCoachTimer(): void {
		if (this.coachTimer) {
			clearTimeout(this.coachTimer)
			this.coachTimer = null
		}
	}

	private async loadPreviewData(): Promise<void> {
		// Dev-only shortcut: ?devPreview=1 injects static mock data so the LP
		// demo can be reviewed without a running backend.
		if (
			import.meta.env.DEV &&
			new URLSearchParams(window.location.search).get('devPreview') === '1'
		) {
			this.dateGroups = buildDevPreviewGroups()
			return
		}

		const previewIds = getPreviewArtistIds()
		if (previewIds.length === 0) return

		this.abortController?.abort()
		this.abortController = new AbortController()

		try {
			const groups = await this.concertService.listByArtists(
				previewIds,
				'JP',
				'JP-13',
				this.abortController.signal,
			)

			// The list reaches into the past; a sample of past dates tells a
			// visitor the service is stale.
			this.previewSource = groups.filter((g) =>
				isFromTodayInJapan(g.date?.value),
			)
			this.showPreview(this.previewSource)
		} catch (err) {
			this.logger.warn('Preview data load failed', { error: err })
		}
	}

	/** Venue and area names are chosen by language when the cards are built. */
	@watch((vm: WelcomeRoute) => vm.currentLocale)
	protected onCurrentLanguageChanged(): void {
		if (this.previewSource) this.showPreview(this.previewSource)
	}

	/** Build the demo's cards from `groups`, unless too few artists have concerts. */
	private showPreview(groups: ProximityGroup[]): void {
		// Build artist map from configured names (preview has no followed artists).
		// Preview-only synthetic hype. Intentionally NOT DEFAULT_HYPE — `watch`
		// makes preview concerts render as "unmatched" (faded-poster treatment)
		// per the passion-level hype-lane match rule, which keeps the welcome
		// page softer than a real fan's timetable. Changing this to DEFAULT_HYPE
		// would shift the visual treatment to "matched" (festival-stage) and
		// alter the welcome page's intended aesthetic.
		const artistMap = new Map<string, { artist: Artist; hype: Hype }>()
		for (const [id, name] of getPreviewArtistNameMap()) {
			artistMap.set(id, {
				artist: { id, name, mbid: '' },
				hype: 'watch',
			})
		}

		const allGroups = this.concertService.toDateGroups(groups, artistMap)

		// Cap preview at ~30 concerts to avoid overwhelming the visitor
		const MAX_PREVIEW_CONCERTS = 30
		const capped: DateGroup[] = []
		let total = 0
		const artistsWithData = new Set<string>()

		for (const g of allGroups) {
			const concerts = [...g.home, ...g.nearby, ...g.away]
			// resolved counts only the concerts that contribute a real
			// artist to artistsWithData. Counting every concert (incl.
			// those with blank artistId from a failed performer
			// resolution) could exhaust the 30-slot cap on unresolved
			// rows alone, breaking the loop before enough artist-matched
			// concerts are seen and silently suppressing the preview
			// even when valid data exists past the cap boundary.
			let resolved = 0
			for (const c of concerts) {
				if (c.artistId) {
					artistsWithData.add(c.artistId)
					resolved++
				}
			}
			total += resolved
			// Drop the entire group when none of its concerts resolved
			// AND strip blank-artist concerts from partially-resolved
			// groups before pushing. The previous group-level guard
			// alone still leaked individual ghost cards from a mixed
			// group into the unauthenticated preview.
			if (resolved > 0) {
				capped.push({
					...g,
					home: g.home.filter((c) => c.artistId),
					nearby: g.nearby.filter((c) => c.artistId),
					away: g.away.filter((c) => c.artistId),
				})
			}
			if (total >= MAX_PREVIEW_CONCERTS) break
		}

		if (artistsWithData.size < PREVIEW_MIN_ARTISTS_WITH_CONCERTS) {
			this.logger.debug('Not enough artists with concerts for preview', {
				found: artistsWithData.size,
			})
			return
		}

		this.dateGroups = capped
	}

	/**
	 * Apply a language picked from the radio group. Driven by the radio's
	 * `change.trigger` (one-way `checked.bind` reads the projection from
	 * UserStore, this writes through it) rather than a standalone @observable
	 * mirror. Routes through the shared `changeLocale`, which on the
	 * unauthenticated path applies `i18n.setLocale` then persists the choice to
	 * the single `localStorage['language']` key.
	 */
	public async selectLanguage(newLocale: string): Promise<void> {
		if (!newLocale || newLocale === this.i18n.getLocale()) return
		// Welcome is anonymous-only — canLoad redirects authenticated
		// callers to /timetable before this code runs, so
		// `authService.isAuthenticated` is guaranteed false here. The
		// `userStore.updatePreferredLanguage` branch inside changeLocale
		// is therefore intentional dead code from this call site.
		//
		// We still call the shared changeLocale (rather than inlining the
		// anonymous path) so the welcome page and settings page route
		// every locale change through one validation + persistence policy.
		await changeLocale(
			{
				i18n: this.i18n,
				auth: this.authService,
				userStore: this.userStore,
				storage: this.storage,
			},
			newLocale,
		)
	}

	async canLoad(): Promise<NavigationInstruction | boolean> {
		this.logger.debug('Checking if landing page can load')

		await this.authService.ready

		if (this.authService.isAuthenticated) {
			// The root of the app is where the hosted login lands after creating
			// a passkey; the marker left before leaving sends the fan back to
			// passkey management (design D4).
			const passkeyReturn = takePasskeyReturn()
			if (passkeyReturn) {
				this.logger.info('Returning after creating a passkey')
				return passkeyReturn
			}
			this.logger.info('User is authenticated, redirecting to timetable')
			return 'timetable'
		}

		// A guest never keeps a marker.
		takePasskeyReturn()

		// Welcome is intentionally reachable during onboarding so users can
		// re-read the value proposition. Merely viewing it must not reset
		// onboarding — onboardingStep only changes when [Get Started] is tapped
		// (see handleGetStarted). Login is reachable from Settings, so Welcome
		// is no longer the only way back to an auth entry.
		return true
	}

	/**
	 * Scrolls the guided demo into view. Whether the scroll is smooth or instant is
	 * decided entirely by the scroll container's CSS `scroll-behavior` (`smooth`,
	 * overridden to `auto` under `prefers-reduced-motion`) — no `behavior` is passed
	 * here so motion policy has a single source of truth in CSS. No-op when the demo
	 * is not rendered (i.e. `dateGroups` is empty).
	 */
	scrollToPreview(): void {
		this.host
			.querySelector<HTMLElement>('.welcome-demo')
			?.scrollIntoView({ block: 'start' })
	}

	/** Scrolls from the opening to Screen 1; the motion is the CSS's, as above. */
	scrollToHero(): void {
		this.heroEl
			?.querySelector('.welcome-hero')
			?.scrollIntoView({ block: 'start' })
	}

	async handleGetStarted(): Promise<void> {
		this.logger.info('Get Started tapped, entering onboarding')
		this.analytics.capture(Events.OnboardingStarted, {})
		// Just navigate to discovery — onboarding is a single flag that already
		// defaults to true for a not-yet-completed user, and guest data is
		// preserved. There is no step cursor to set.
		try {
			await this.router.load('discovery')
		} catch (err) {
			this.logger.error('Failed to navigate to discovery', { error: err })
			this.ea.publish(new Snack(this.i18n.tr('welcome.error.navigation')))
		}
	}

	async handleLogin(): Promise<void> {
		this.logger.info('Login tapped')
		// Guest follows, home and help-seen flags are kept, exactly as for sign-up
		// and the Settings [Log In]: the auth callback merges them into the
		// account and then clears the guest slices (spec stories/sign-up-or-sign-in,
		// "Guest follows and hype levels are merged after the account is resolved"). Leftover
		// guest data cannot make an existing user see PostSignupDialog: the callback
		// shows it only for the sign-up flow marker AND a User the server just created.
		this.errorBoundary.addBreadcrumb('action', 'start_sign_in')
		try {
			await this.authService.signIn({
				uiLocales: currentLanguage(this.i18n),
				source: 'welcome',
			})
		} catch (err) {
			this.logger.error('Failed to start sign-in flow', { error: err })
			this.ea.publish(new Snack(this.i18n.tr('welcome.error.login')))
		}
	}
}

/**
 * Static mock DateGroup data for local dev review of the LP demo. Distributes
 * concerts across the HOME / NEAR / AWAY lanes (like real proximity data) so the
 * timetable reads as full, not lop-sided. Only reachable when
 * `import.meta.env.DEV && ?devPreview=1` — never ships.
 */
function buildDevPreviewGroups(): DateGroup[] {
	const artist = (id: string, name: string): Artist => ({ id, name, mbid: '' })
	const concert = (
		id: string,
		name: string,
		venue: string,
		location: string,
		date: Date,
		start: string,
		open: string,
		title: string,
	): Concert => ({
		id,
		artistName: name,
		artistId: id,
		performers: [{ id: '', name }],
		venueName: venue,
		locationLabel: location,
		date,
		startTime: start,
		openTime: open,
		title,
		sourceUrl: 'https://example.com',
		isFirstParty: false,
		hypeLevel: 'watch',
		matched: false,
		artistHue: artistHue(name),
		artist: artist(id, name),
	})

	return [
		{
			dateKey: '2026-09-15',
			isFirstOfMonth: true,
			home: [
				concert(
					'm1',
					'Mrs. GREEN APPLE',
					'東京ドーム',
					'東京都文京区',
					new Date('2026-09-15'),
					'18:00',
					'17:00',
					'Mrs. GREEN APPLE ARENA TOUR 2026',
				),
			],
			nearby: [
				concert(
					'm2',
					'YOASOBI',
					'幕張メッセ',
					'千葉県千葉市',
					new Date('2026-09-15'),
					'19:00',
					'18:00',
					'YOASOBI LIVE 2026',
				),
			],
			away: [
				concert(
					'm3',
					'King Gnu',
					'大阪城ホール',
					'大阪府大阪市',
					new Date('2026-09-15'),
					'18:30',
					'17:30',
					'King Gnu LIVE 2026',
				),
			],
		},
		{
			dateKey: '2026-09-20',
			isFirstOfMonth: false,
			home: [
				concert(
					'm4',
					'Official髭男dism',
					'ぴあアリーナMM',
					'神奈川県横浜市',
					new Date('2026-09-20'),
					'17:00',
					'16:00',
					'Official髭男dism one-man live 2026',
				),
			],
			nearby: [
				concert(
					'm5',
					'Vaundy',
					'横浜アリーナ',
					'神奈川県横浜市',
					new Date('2026-09-20'),
					'18:00',
					'17:00',
					'Vaundy LIVE TOUR',
				),
			],
			away: [],
		},
		{
			dateKey: '2026-09-28',
			isFirstOfMonth: false,
			home: [
				concert(
					'm6',
					'Creepy Nuts',
					'さいたまスーパーアリーナ',
					'埼玉県さいたま市',
					new Date('2026-09-28'),
					'18:00',
					'17:00',
					'Creepy Nuts LIVE TOUR',
				),
			],
			nearby: [],
			away: [
				concert(
					'm7',
					'Ado',
					'マリンメッセ福岡',
					'福岡県福岡市',
					new Date('2026-09-28'),
					'17:30',
					'16:30',
					'Ado JAPAN TOUR',
				),
			],
		},
	]
}
