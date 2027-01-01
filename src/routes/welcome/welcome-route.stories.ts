import { IRouter, type RouteNode } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, LifecycleHooks, Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import { scrollEnded } from '../../../.storybook/scroll-ended'
import { typefaceOf } from '../../../.storybook/typeface'
import { IHistory } from '../../adapter/browser/history'
import { ILocalStorage } from '../../adapter/storage/local-storage'
import { ConcertSheet } from '../../components/concert-sheet/concert-sheet'
import { ConcertCard } from '../../components/timetable-grid/concert-card'
import { TimetableGrid } from '../../components/timetable-grid/timetable-grid'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import { GuideTargetCustomAttribute } from '../../custom-attributes/guide-target'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IConcertStore } from '../../services/concert-store'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IFollowStore } from '../../services/follow-store'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import { DateValueConverter } from '../../value-converters/date'
import { standInFilm } from './opening/stand-in-player.fixture'
import { WelcomeRoute } from './welcome-route'

// A route story: every store and service the route resolves is a fake
// registered through `items`, so nothing reaches the network (AGENTS.md,
// "Route stories"). It renders the route's own layout, the scroll container
// the hero and the demo sit in, which no component story shows.

const items = [
	Registration.instance(IAuthService, { ready: Promise.resolve() }),
	Registration.instance(IUserStore, { currentLanguage: 'ja' }),
	Registration.instance(ILocalStorage, {}),
	Registration.instance(IFollowStore, {}),
	Registration.instance(IRouter, { load: async () => true }),
	Registration.instance(IErrorBoundaryService, {}),
	Registration.instance(IConcertStore, {}),
	Registration.instance(IAnalyticsService, { capture: () => {} }),
	standInFilm,
	Registration.instance(IAudioEngine, { muted: false }),
	// Stands in for the router, which hands the route its address.
	LifecycleHooks.define(
		{},
		class {
			binding(vm: unknown): void {
				if (vm instanceof WelcomeRoute) {
					vm.loading({}, { queryParams: new URLSearchParams() } as RouteNode)
				}
			}
		},
	),
]

// The detail sheet opens from a card tap, which no story here makes; the
// route only holds a reference to it, so an empty element stands in.
const ConcertSheetStub = CustomElement.define(
	{ name: 'concert-sheet', template: '' },
	class {},
)

const register = [WelcomeRoute, BusyOnClickCustomAttribute, ConcertSheetStub]

const meta = {
	title: 'Routes/Welcome',
	component: WelcomeRoute,
} satisfies Meta<typeof WelcomeRoute>

export default meta
type Story = StoryObj<typeof meta>

/**
 * The route with its demo, on a screen as tall as the viewport (the hero and
 * the demo are one viewport each). The route shows the demo's preview data
 * when the address carries `?devPreview=1` (a development shortcut that
 * needs no backend); the story sets it before the route attaches and puts the
 * address back when it ends.
 */
const originalUrl = `${location.pathname}${location.search}`

export const RevealingThePreview = {
	tags: ['reduced-motion'],
	render: () => {
		history.replaceState(null, '', `${location.pathname}?devPreview=1`)
		return defineAureliaStory({
			template:
				'<au-viewport style="display: grid; block-size: 100svh"><welcome-route></welcome-route></au-viewport>',
			register,
			items,
		})
	},
	play: async ({ canvasElement, globals }) => {
		try {
			const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
			if (import.meta.env.MODE === 'test') {
				await expect(typeof globals.reducedMotion).toBe('boolean')
				await expect(reduce).toBe(globals.reducedMotion)
			}
			const route = canvasElement.querySelector<HTMLElement>('welcome-route')
			if (!route) throw new Error('route not rendered')
			const demo = await waitFor(() => {
				const el = route.querySelector<HTMLElement>('.welcome-demo')
				if (!el) throw new Error('demo not rendered yet')
				return el
			})
			const button = route.querySelector<HTMLElement>(
				'[data-testid="welcome-see-preview"]',
			)
			if (!button) throw new Error('scroll affordance not rendered')
			await expect(route.scrollTop).toBe(0)
			const gap = () =>
				demo.getBoundingClientRect().top - route.getBoundingClientRect().top

			// The motion is the scroll container's own: smooth by default, an
			// instant jump under reduced motion.
			await expect(getComputedStyle(route).scrollBehavior).toBe(
				reduce ? 'auto' : 'smooth',
			)

			// @spec components/infrastructure/fan/web/route/welcome "Tapping the scroll affordance reveals the preview"
			// @spec components/infrastructure/fan/web/route/welcome "Reduced motion preference disables smooth scroll"
			// The `scroll` events are counted: a smooth scroll is many of them, an
			// instant jump one. `scrollend` is awaited from before the tap, so it
			// is not missed.
			let scrolls = 0
			const count = () => {
				scrolls++
			}
			route.addEventListener('scroll', count)
			await scrollEnded(route, () => {
				void userEvent.click(button)
			})
			route.removeEventListener('scroll', count)
			await expect(Math.abs(gap())).toBeLessThanOrEqual(1)
			// Smooth by default, so it took more than one step; an instant jump
			// under reduced motion is a single one.
			if (reduce) await expect(scrolls).toBe(1)
			else await expect(scrolls).toBeGreaterThan(1)
		} finally {
			history.replaceState(null, '', originalUrl)
		}
	},
} satisfies Story

/**
 * A visitor taps a card of the demo timetable: the real detail sheet opens,
 * with the official information, the venue and the calendar link, and nothing
 * that needs an account or starts sign-up.
 */
export const CardOpensTheDetailView = {
	render: () => {
		history.replaceState(null, '', `${location.pathname}?devPreview=1`)
		return defineAureliaStory({
			template:
				'<au-viewport style="display: grid; block-size: 100svh"><welcome-route></welcome-route></au-viewport>',
			register: [
				WelcomeRoute,
				BusyOnClickCustomAttribute,
				ConcertSheet,
				TimetableGrid,
				ConcertCard,
				GuideTargetCustomAttribute,
				DateValueConverter,
			],
			items: [
				...items.filter(
					(r) => r !== items[0] && r !== items[3] && r !== items[5],
				),
				Registration.instance(IErrorBoundaryService, {
					addBreadcrumb() {},
				}),
				Registration.instance(IAuthService, {
					ready: Promise.resolve(),
					isAuthenticated: false,
				}),
				Registration.instance(IFollowStore, {
					followedIds: new Set(),
					hypeByArtist: new Map(),
				}),
				Registration.instance(ITicketJourneyStore, {
					journeyMap: new Map(),
					known: true,
					statusFor: () => undefined,
				}),
				Registration.instance(INotificationPromptService, {
					pushState: async () => 'offerable',
				}),
				Registration.instance(IHistory, {
					pushState() {},
					replaceState() {},
				}),
			],
		})
	},
	play: async ({ canvasElement }) => {
		try {
			const route = canvasElement.querySelector<HTMLElement>('welcome-route')
			if (!route) throw new Error('route not rendered')
			// The demo opens on the mock notification; its tap reveals the
			// timetable.
			const notification = await waitFor(() => {
				const el = route.querySelector<HTMLElement>(
					'[data-testid="welcome-demo-notification"] button',
				)
				if (!el) throw new Error('no notification yet')
				return el
			})
			notification.scrollIntoView()
			await userEvent.click(notification)
			const card = await waitFor(() => {
				const el = route.querySelector<HTMLElement>(
					'.welcome-demo-timetable [data-live-card]',
				)
				if (!el) throw new Error('no card yet')
				return el
			})
			// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
			await expect(
				typefaceOf(route.querySelector('.welcome-section-tagline')),
			).toBe('851 Makapop')
			card.scrollIntoView()
			await userEvent.click(card)
			const sheet = await waitFor(() => {
				const el = route.querySelector<HTMLElement>(
					'concert-sheet .sheet-content',
				)
				if (!el) throw new Error('detail view not open yet')
				return el
			})

			// @spec components/infrastructure/fan/web/global/design-tokens "Event title and artist on the concert sheet"
			const size = (el: Element | null) => [
				typefaceOf(el),
				el && getComputedStyle(el).fontSize,
			]
			await expect(size(sheet.querySelector('.sheet-event-title'))).toEqual([
				'851 Makapop',
				'24px',
			])
			await expect(size(sheet.querySelector('.sheet-artist-name'))).toEqual([
				'851 Makapop',
				'22px',
			])
			// @spec components/infrastructure/fan/web/route/welcome "Card opens the real detail view"
			await expect(sheet.querySelector('a.official-site')).not.toBeNull()
			await expect(
				sheet.querySelector('[data-testid="add-to-calendar"]'),
			).not.toBeNull()
			await expect(
				sheet.querySelector('[data-testid="journey-notify-btn"]'),
			).toBeNull()
			await expect(sheet.querySelector('[data-testid="push-line"]')).toBeNull()
			await expect(sheet.querySelector('.journey-row')).toBeNull()
			await expect(
				sheet.querySelector('[data-testid="sheet-notify-guide"]'),
			).toBeNull()
		} finally {
			history.replaceState(null, '', originalUrl)
		}
	},
} satisfies Story
