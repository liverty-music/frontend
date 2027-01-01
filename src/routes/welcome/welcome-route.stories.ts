import { IRouter, type RouteNode } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, LifecycleHooks, Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import { typefaceOf } from '../../../.storybook/typeface'
import { atSize } from '../../../.storybook/viewport'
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
import type { OpeningFilm } from './opening/opening-film'
import {
	standInEndlessFilm,
	standInFilm,
} from './opening/stand-in-player.fixture'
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
	Registration.instance(IAudioEngine, { muted: true }),
]

/** Stands in for the router, which hands the route its address. */
const atAddress = (film: OpeningFilm) =>
	LifecycleHooks.define(
		{},
		class {
			binding(vm: unknown): void {
				if (vm instanceof WelcomeRoute) {
					vm.loading({}, {
						queryParams: new URLSearchParams({ film }),
					} as RouteNode)
				}
			}
		},
	)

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

const originalUrl = `${location.pathname}${location.search}`

/**
 * The route with its demo, on a screen as tall as the viewport (each of its
 * screens is one viewport). The route shows the demo's preview data when the
 * address carries `?devPreview=1` (a development shortcut that needs no
 * backend); the story sets it before the route attaches and puts the address
 * back when it ends (`withRoute`).
 */
const routeWith = (film: OpeningFilm, player = standInFilm) => {
	history.replaceState(null, '', `${location.pathname}?devPreview=1`)
	return defineAureliaStory({
		template:
			'<au-viewport style="display: grid; block-size: 100svh"><welcome-route></welcome-route></au-viewport>',
		register,
		items: [...items, player, atAddress(film)],
	})
}

const find = (root: ParentNode, selector: string) =>
	waitFor(() => {
		const el = root.querySelector<HTMLElement>(selector)
		if (!el) throw new Error(`${selector} is not rendered`)
		return el
	})

async function withRoute(
	canvasElement: HTMLElement,
	check: (route: HTMLElement) => Promise<void>,
): Promise<void> {
	try {
		const route = await find(canvasElement, 'welcome-route')
		await find(route, '.welcome-demo')
		await find(route, 'welcome-opening[data-drawn]')
		await check(route)
	} finally {
		history.replaceState(null, '', originalUrl)
	}
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/** Scrolls to this many screens below the opening, also between two of them. */
async function scrollTo(route: HTMLElement, screens: number): Promise<void> {
	route.style.scrollSnapType = 'none'
	route.scrollTop = screens * route.clientHeight
	await frame()
	await frame()
}

/** How an element is drawn now: how it is scaled and moved, and how clear. */
function look(route: HTMLElement, selector: string, pseudo?: string) {
	const style = getComputedStyle(route.querySelector(selector)!, pseudo)
	const { a, d, e, f } = new DOMMatrix(
		style.transform === 'none' ? '' : style.transform,
	)
	return { across: a, down: d, x: e, y: f, opacity: Number(style.opacity) }
}

const UNMOVED = { across: 1, down: 1, x: 0, y: 0 }

/** A phone and a PC, the two sizes the changes were designed at. */
const SIZES = [
	[412, 860],
	[1280, 720],
] as const

/** Starts the film of the waiting picture and waits for the complete name. */
async function playToTheName(route: HTMLElement): Promise<void> {
	await userEvent.click(
		await find(route, '[data-testid="welcome-opening-tap"]'),
	)
	await find(route, 'welcome-opening[data-state="complete"]')
}

/** Beam: the visitor passes through the light in the letters to Screen 1. */
export const ThroughTheLettersOfBeam = {
	render: () => routeWith('beam'),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			await playToTheName(route)
			for (const [width, height] of SIZES) {
				await atSize(width, height, async () => {
					// @spec components/infrastructure/fan/web/route/welcome "Through the letters of Beam"
					const picture = () => look(route, '.welcome-opening-picture')
					await scrollTo(route, 0)
					await expect(picture()).toEqual({ ...UNMOVED, opacity: 1 })
					await expect(
						getComputedStyle(route.querySelector('.welcome-opening-picture')!)
							.mixBlendMode,
					).toBe('multiply')

					await scrollTo(route, 0.5)
					const halfway = picture()
					await expect(halfway.across).toBeGreaterThan(1.5)
					await expect(halfway.across).toBeLessThan(26)

					// Screen 1 is seen through the letter in the middle of the screen.
					await scrollTo(route, 0.8)
					const opening = route.querySelector<HTMLElement>('welcome-opening')!
					const letter = (name: string) =>
						Number(opening.style.getPropertyValue(name))
					const through = picture()
					await expect(through.across).toBeCloseTo(26, 0)
					await expect(through.x).toBeCloseTo(
						width / 2 - letter('--letter-x'),
						0,
					)
					await expect(through.y).toBeCloseTo(
						height / 2 - letter('--letter-y'),
						0,
					)

					// The headline stands alone.
					await scrollTo(route, 1)
					await expect(picture().opacity).toBe(0)
					await expect(look(route, '.welcome-opening-backdrop').opacity).toBe(0)
					await expect(
						look(route, '.welcome-screens', '::before').opacity,
					).toBe(0)
					await expect(look(route, 'welcome-hero')).toEqual({
						...UNMOVED,
						opacity: 1,
					})

					// @spec components/infrastructure/fan/web/route/welcome "Back again"
					await scrollTo(route, 0.5)
					await expect(picture()).toEqual(halfway)
				})
			}
		}),
} satisfies Story

/** Beam before a tap: the record grows, and its grooves give way to Screen 1. */
export const IntoTheRecord = {
	render: () => routeWith('beam'),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			for (const [width, height] of SIZES) {
				await atSize(width, height, async () => {
					// @spec components/infrastructure/fan/web/route/welcome "Into the record without a tap"
					await scrollTo(route, 0.8)
					await expect(route.querySelector('welcome-opening')).toHaveAttribute(
						'data-change',
						'record',
					)
					const picture = look(route, '.welcome-opening-picture')
					await expect(picture.across).toBeCloseTo(26, 0)
					await expect(picture.opacity).toBeGreaterThan(0)
					await scrollTo(route, 1)
					await expect(look(route, '.welcome-opening-picture').opacity).toBe(0)
				})
			}
		}),
} satisfies Story

/** Signal: the picture shrinks to a line of light, which opens as Screen 1. */
export const SignalsLine = {
	render: () => routeWith('signal'),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			await playToTheName(route)
			for (const [width, height] of SIZES) {
				await atSize(width, height, async () => {
					// @spec components/infrastructure/fan/web/route/welcome "Signal's line"
					const line = () => look(route, '.welcome-opening-line')
					const dark = (half: '::before' | '::after') =>
						look(route, '.welcome-opening-backdrop', half).down
					await scrollTo(route, 0)
					await expect(line().opacity).toBe(0)

					await scrollTo(route, 0.4)
					await expect(
						look(route, '.welcome-opening-picture').down,
					).toBeLessThan(0.1)
					await expect(line().opacity).toBe(1)
					// Until the line opens, the dark hides Screen 1.
					await scrollTo(route, 0.6)
					await expect([dark('::before'), dark('::after')]).toEqual([1, 1])

					await scrollTo(route, 0.8)
					for (const half of ['::before', '::after'] as const) {
						await expect(dark(half)).toBeGreaterThan(0)
						await expect(dark(half)).toBeLessThan(1)
					}

					await scrollTo(route, 1)
					await expect([dark('::before'), dark('::after')]).toEqual([0, 0])
					await expect(line().opacity).toBe(0)
					await expect(look(route, 'welcome-hero')).toEqual({
						...UNMOVED,
						opacity: 1,
					})
				})
			}
		}),
} satisfies Story

/** Under reduced motion the opening only fades, and so does Screen 1. */
export const FadingUnderReducedMotion = {
	tags: ['reduced-motion'],
	render: () => routeWith('beam'),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			if (!matchMedia('(prefers-reduced-motion: reduce)').matches) return
			// @spec components/infrastructure/fan/web/route/welcome "Reduced motion fades"
			const clear: number[] = []
			for (const screens of [0, 0.4, 0.6, 1, 1.3, 1.5, 2]) {
				await scrollTo(route, screens)
				clear.push(look(route, 'welcome-opening').opacity)
				for (const part of [
					'.welcome-opening-picture',
					'welcome-opening',
					'welcome-hero',
					'.welcome-hero',
					'.welcome-demo',
				]) {
					await expect(look(route, part)).toMatchObject(UNMOVED)
				}
			}
			await expect(clear[0]).toBe(1)
			await expect(clear[1]).toBeGreaterThan(clear[2])
			await expect(clear[3]).toBe(0)
		}),
} satisfies Story

/** Only the screen in view can be reached, and the notification comes with the scroll. */
export const OneScreenAtATime = {
	render: () => routeWith('beam'),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			// @spec components/infrastructure/fan/web/route/welcome "One screen at a time"
			const screens = ['welcome-opening', 'welcome-hero', '.welcome-demo']
			const reachable = () =>
				screens.filter((s) => !route.querySelector<HTMLElement>(s)!.inert)
			for (const [i, screen] of screens.entries()) {
				await scrollTo(route, i)
				await waitFor(() => expect(reachable()).toEqual([screen]))
			}
			// @spec components/infrastructure/fan/web/route/welcome "Demo begins on scroll entry"
			const notification = () => look(route, '.welcome-notification-trigger')
			await expect(notification()).toEqual({ ...UNMOVED, opacity: 1 })
			await scrollTo(route, 1.4)
			await expect(notification().across).toBeLessThan(1)
			await expect(look(route, '.welcome-hero').across).toBeLessThan(1)
		}),
} satisfies Story

/** The page holds still while the film plays that the visitor started. */
export const HeldWhileTheFilmPlays = {
	render: () => routeWith('beam', standInEndlessFilm),
	play: async ({ canvasElement }) =>
		withRoute(canvasElement, async (route) => {
			await expect(getComputedStyle(route).overflowY).toBe('auto')
			await userEvent.click(
				await find(route, '[data-testid="welcome-opening-tap"]'),
			)
			await waitFor(() =>
				expect(getComputedStyle(route).overflowY).toBe('hidden'),
			)
			// A scroll that was under way ends on the opening.
			route.scrollTop = 100
			await waitFor(() => expect(route.scrollTop).toBe(0))
		}),
} satisfies Story

export const RevealingThePreview = {
	tags: ['reduced-motion'],
	render: () => routeWith('beam'),
	play: async ({ canvasElement, globals }) =>
		withRoute(canvasElement, async (route) => {
			const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
			if (import.meta.env.MODE === 'test') {
				await expect(typeof globals.reducedMotion).toBe('boolean')
				await expect(reduce).toBe(globals.reducedMotion)
			}
			route.scrollTop = route.clientHeight
			const button = await find(
				route,
				'welcome-hero:not([inert]) [data-testid="welcome-see-preview"]',
			)
			const demo = await find(route, '.welcome-demo')
			const gap = () =>
				Math.abs(
					demo.getBoundingClientRect().top - route.getBoundingClientRect().top,
				)
			await frame()

			// @spec components/infrastructure/fan/web/route/welcome "Tapping the scroll affordance reveals the preview"
			// @spec components/infrastructure/fan/web/route/welcome "Reduced motion preference disables smooth scroll"
			// The `scroll` events are counted: a glide is many of them, a jump one.
			let scrolls = 0
			const count = () => {
				scrolls++
			}
			route.addEventListener('scroll', count)
			await userEvent.click(button)
			await waitFor(() => expect(gap()).toBeLessThanOrEqual(1), {
				timeout: 10_000,
			})
			await frame()
			route.removeEventListener('scroll', count)
			if (reduce) await expect(scrolls).toBe(1)
			else await expect(scrolls).toBeGreaterThan(5)
		}),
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
				standInFilm,
				atAddress('beam'),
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
			route.scrollTop = 2 * route.clientHeight
			await waitFor(() => expect(notification.closest('[inert]')).toBeNull())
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
