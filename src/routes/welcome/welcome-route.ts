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
import { type Glide, glideTo } from '../../lib/dom/glide'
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

/** The three screens of Welcome: the opening, Screen 1 and Screen 2. */
type WelcomeScreen = 'opening' | 'hero' | 'demo'

/**
 * The shares of the viewport at which the view observer reports. A screen is
 * the one the visitor sees from 0.55 of the viewport on, and no longer from 0.45
 * down. The opening covers the viewport from 0.99 (a whole box can measure a hair less than 1) and is out of
 * sight below 0.001, less than a pixel.
 */
const SEEN = 0.55
const LEFT = 0.45
const COVERS = 0.99
const IN_VIEW = 0.001

/** How long the page glides from one screen to the next, in milliseconds. */
const GLIDE_MS = 1300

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
	public dateGroups: DateGroup[] = []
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

	/** True while the notification plays its exit animation, before the swap. */
	public demoExiting = false

	/** Bound via `component.ref` — the real detail sheet opened by card taps. */
	public detailSheet?: ConcertSheet

	/** The screen the visitor sees; the others are inert. */
	public screen: WelcomeScreen = 'opening'
	/** The opening fills the viewport, so the ambient background rests behind it. */
	public openingCovers = true
	/** Screen 1 has not yet taken the whole place of the opening. */
	public openingInView = true

	/** The film the visitor started plays, and the page holds still for it. */
	@observable public held = false

	/** Set by `ref` in the template: the screens' places in the scroll. */
	public openingSpot!: HTMLElement
	public heroSpot!: HTMLElement
	/** Set by `ref` in the template: the screens. */
	public openingEl!: HTMLElement
	public heroEl!: HTMLElement
	public demoEl?: HTMLElement

	/** The opening film of this visit, which the events name. */
	public opening!: ChosenFilm
	private viewObserver: IntersectionObserver | null = null
	private heroViewed = false
	private glide: Glide | null = null

	private abortController: AbortController | null = null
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
		this.viewObserver?.disconnect()
		this.viewObserver = null
		this.glide?.stop()
		this.held = false
	}

	/**
	 * Follows which screen the visitor sees, by the places the screens have in the
	 * scroll: the screens themselves lie in one place.
	 */
	private observeScreens(): void {
		const share = { opening: 1, hero: 0 }
		this.viewObserver = new IntersectionObserver(
			(entries) => {
				for (const { target, intersectionRatio } of entries) {
					share[target === this.heroSpot ? 'hero' : 'opening'] =
						intersectionRatio
				}
				this.openingCovers = share.opening >= COVERS
				this.openingInView = share.opening >= IN_VIEW
				if (share.opening >= SEEN) this.showScreen('opening')
				else if (share.hero >= SEEN) this.showScreen('hero')
				// What is left of the viewport is the demo's.
				else if (share.opening + share.hero <= LEFT) this.showScreen('demo')
			},
			{ threshold: [IN_VIEW, LEFT, SEEN, COVERS] },
		)
		this.viewObserver.observe(this.openingSpot)
		this.viewObserver.observe(this.heroSpot)
	}

	/** The page shows this screen. */
	private showScreen(screen: WelcomeScreen): void {
		if (screen !== this.screen) this.moveTo(screen)
		if (screen === 'hero') this.onHeroSeen()
		else if (screen === 'demo') this.startDemo()
	}

	/**
	 * The screen left behind becomes inert and loses the focus. Where the focus
	 * was in it, it goes on with the visitor, so that the next Tab reaches the
	 * controls of the screen they see.
	 */
	private moveTo(screen: WelcomeScreen): void {
		const screens = {
			opening: this.openingEl,
			hero: this.heroEl,
			demo: this.demoEl,
		}
		const follows = screens[this.screen]?.contains(document.activeElement)
		this.screen = screen
		if (!follows) return
		void tasksSettled().then(() =>
			screens[screen]?.focus({ preventScroll: true }),
		)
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
	 * Holds the page on the opening. A scroll the browser had already begun can
	 * still land after the tap; the film would rest out of sight, and the page
	 * would never be released.
	 */
	protected heldChanged(): void {
		this.host.removeEventListener('scroll', this.returnToOpening)
		if (!this.held) return
		this.glide?.stop()
		this.returnToOpening()
		this.host.addEventListener('scroll', this.returnToOpening)
	}

	private readonly returnToOpening = (): void => {
		if (this.host.scrollTop !== 0) this.host.scrollTop = 0
	}

	/**
	 * Begin the guided demo, the first time it comes into view. With motion: hold
	 * on the notification (S0) and start the auto-advance timer. Under reduced
	 * motion: skip straight to the interactive timetable, so that nothing moves
	 * and the end state is usable at once.
	 */
	private startDemo(): void {
		if (this.demoStarted) return
		this.demoStarted = true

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

	/** Glides to the demo; there is none without preview data. */
	scrollToPreview(): void {
		this.glideTo(this.demoEl)
	}

	/** Glides from the opening to Screen 1. */
	scrollToHero(): void {
		this.glideTo(this.heroSpot)
	}

	/**
	 * The browser's own smooth scroll takes half a second, too short to see one
	 * screen change into the other. Under reduced motion the page jumps.
	 */
	private glideTo(target: HTMLElement | undefined): void {
		if (!target) return
		this.glide?.stop()
		const duration = this.animation.reducedMotion ? 0 : GLIDE_MS
		this.glide = glideTo(this.host, target, duration)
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
		// "Guest follows and hype levels are merged after the account is resolved").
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
