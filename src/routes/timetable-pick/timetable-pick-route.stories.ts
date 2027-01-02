import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import { SnackBar } from '../../../shared/ui/snack-bar/snack-bar'
import { PageError } from '../../components/page-error/page-error'
import type { Concert, DateGroup, JourneyStatus } from '../../entities/concert'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import { lineupYear } from '../timetable/share/live-lineup'
import { TimetablePickRoute } from './timetable-pick-route'

// A route story: every store and service the route resolves is a fake
// registered through `items`, so nothing reaches the network (AGENTS.md,
// "Route stories").

const ACTS: [string, string, string][] = [
	['BUMP OF CHICKEN', 'BUMP OF CHICKEN TOUR 2027 RATIO CLAVIS', 'IGアリーナ'],
	['Vaundy', 'Vaundy ASIA ARENA TOUR', 'さいたまスーパーアリーナ'],
	['羊文学', '羊文学 LIVE 2027', 'Zepp Haneda'],
	['Mrs. GREEN APPLE', 'DOME TOUR', '東京ドーム'],
]

/** Concerts still to come in the lineup's year, one for each act. */
function concerts(count: number): Concert[] {
	const year = lineupYear()
	return ACTS.slice(0, count).map(([artist, title, venueName], i) => ({
		id: `concert-${i}`,
		artistName: artist,
		artistId: `artist-${i}`,
		performers: [{ id: `artist-${i}`, name: artist }],
		venueName,
		locationLabel: '',
		date: new Date(year, 11, 20 + i),
		startTime: '',
		timeZone: 'Asia/Tokyo',
		title,
		sourceUrl: '',
		isFirstParty: false,
		hypeLevel: 'away',
		matched: true,
		artistHue: 0,
	}))
}

/** What the faked stores and services received. */
const log: string[] = []

interface Setup {
	count?: number
	marked?: number
	/** How many saves fail before they succeed. */
	saveFails?: number
}

function items({ count = 4, marked = 0, saveFails = 0 }: Setup = {}) {
	let failures = saveFails
	const list = concerts(count)
	const groups: DateGroup[] = [
		{
			dateKey: '',
			isFirstOfMonth: false,
			home: list,
			nearby: [],
			away: [],
		},
	]
	const journeys = {
		journeyMap: new Map<string, JourneyStatus>(
			list.slice(0, marked).map((c) => [c.id, 'tracking']),
		),
		load: async () => journeys.journeyMap,
		setStatus: async (id: string, status: JourneyStatus) => {
			log.push(`set ${id} ${status}`)
			if (failures-- > 0) throw new Error('unavailable')
			journeys.journeyMap = new Map(journeys.journeyMap).set(id, status)
		},
		delete: async (id: string) => {
			log.push(`delete ${id}`)
			journeys.journeyMap.delete(id)
		},
	}
	return [
		Registration.instance(IAuthService, { isAuthenticated: true }),
		Registration.instance(IConcertStore, {
			listFollowed: async () => [],
			toDateGroups: () => groups,
		}),
		Registration.instance(IFollowStore, {
			follows: new Map(list.map((c) => [c.artistId, { hype: 'away' }])),
			listFollowed: async () => {},
		}),
		Registration.instance(ITicketJourneyStore, journeys),
		Registration.instance(IAudioEngine, {
			muted: true,
			prepare: () => {},
			unlock: () => {},
			setMuted: () => {},
			playPaper: () => {},
		}),
		Registration.instance(IHapticService, { pulse: () => {} }),
		Registration.instance(IUserStore, { currentDisplayName: null }),
		Registration.instance(IShareDevice, {
			navigator: {
				canShare: () => true,
				share: async (data: ShareData) => {
					log.push(`share ${data.files?.length}`)
				},
			},
			download: () => {},
		}),
		Registration.instance(IAnalyticsService, {
			capture: (_name: string, props: { concert_count?: number }) => {
				log.push(`concerts ${props.concert_count}`)
			},
		}),
		Registration.instance(IRouter, {
			load: async (path: string) => {
				log.push(`load ${path}`)
				return true
			},
		}),
	]
}

const render = (setup?: Setup) => () => {
	log.length = 0
	return defineAureliaStory({
		template:
			'<div style="block-size: 100dvh"><timetable-pick-route></timetable-pick-route></div><snack-bar></snack-bar>',
		props: {},
		register: [TimetablePickRoute, PageError, SnackBar],
		items: items(setup),
	})
}

const meta = {
	title: 'Routes/TimetablePick',
	component: TimetablePickRoute,
	// Aurelia 2.0.0-rc.2's `repeat.for` throws when it is disposed while a row is
	// still leaving, so a story ends only once its tickets have left.
	afterEach: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await settled(canvasElement)
	},
	globals: { viewport: { value: 'mobile2' } },
	parameters: {
		layout: 'fullscreen',
		// The stack and the stubs are turned and thrown past the edges.
		fitsScreen: { disable: 'tickets fly off the screen by design' },
	},
} satisfies Meta<typeof TimetablePickRoute>

export default meta
type Story = StoryObj<typeof meta>

const find = <T extends Element>(root: Element, selector: string): T => {
	const element = root.querySelector<T>(selector)
	if (!element) throw new Error(`no ${selector}`)
	return element
}
const top = (root: Element) =>
	find<HTMLElement>(root, 'tear-ticket .tear-ticket-card:not([data-under])')
const topArtist = (root: Element) =>
	find(top(root), '.tear-ticket-artist').textContent
const heading = (root: Element) => find(root, 'h1').textContent
/** The ticket torn or thrown away has left, and the next may be handled. */
const settled = (root: Element) =>
	waitFor(() => expect(root.querySelector('[data-leaving]')).toBeNull())

export const Choosing: Story = {
	render: render(),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		expect(canvasElement.querySelectorAll('.pick-empty')).toHaveLength(3)
	},
}

// @spec components/infrastructure/fan/web/route/timetable "Without dragging"
export const TearAndSkip: Story = {
	render: render(),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		await userEvent.click(find(top(canvasElement), '.tear-ticket-stub'))
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[1][0]))
		expect(log).toEqual(['set concert-0 tracking'])
		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.pick-stub')).toHaveLength(1),
		)

		// Thrown away: nothing is saved, and the next one is on top.
		await settled(canvasElement)
		await userEvent.click(find(canvasElement, '.pick-hint'))
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[2][0]))
		expect(log).toEqual(['set concert-0 tracking'])
	},
}

/**
 * The top ticket is pulled by a finger: a pointer goes down on its card, moves
 * `by` px along x and, when it should, lifts.
 */
function pull(root: Element, by: number, release: boolean): void {
	const card = top(root)
	// A synthetic pointer has no capture to take.
	card.setPointerCapture = () => {}
	const at = { x: 120, y: 200 }
	const send = (type: string, x: number) =>
		card.dispatchEvent(
			new PointerEvent(type, {
				bubbles: true,
				pointerId: 7,
				isPrimary: true,
				clientX: x,
				clientY: at.y,
			}),
		)
	send('pointerdown', at.x)
	send('pointermove', at.x + by)
	if (release) send('pointerup', at.x + by)
}

// @spec components/infrastructure/fan/web/route/timetable "Tear a ticket"
export const PullToTear: Story = {
	render: render(),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))

		// Far to the right, past the tear, with no need to lift the finger.
		pull(canvasElement, 400, false)

		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[1][0]))
		expect(log).toEqual(['set concert-0 tracking'])
		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.pick-stub')).toHaveLength(1),
		)
	},
}

// @spec components/infrastructure/fan/web/route/timetable "Throw a ticket away"
export const PullToThrow: Story = {
	render: render(),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))

		pull(canvasElement, -300, true)

		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[1][0]))
		// Nothing is saved, and no stub is added.
		expect(log).toEqual([])
		expect(canvasElement.querySelectorAll('.pick-stub')).toHaveLength(0)
	},
}

// @spec components/infrastructure/fan/web/route/timetable "Put a stub back"
export const PutBack: Story = {
	render: render(),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		top(canvasElement).focus()
		await userEvent.keyboard('{ArrowRight}')
		await waitFor(() =>
			expect(canvasElement.querySelector('.pick-stub')).not.toBeNull(),
		)
		await userEvent.click(find(canvasElement, '.pick-stub'))
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		await waitFor(() =>
			expect(log).toEqual(['set concert-0 tracking', 'delete concert-0']),
		)
		expect(canvasElement.querySelectorAll('.pick-empty')).toHaveLength(3)
	},
}

// @spec components/infrastructure/fan/web/route/timetable "Saving fails"
export const SavingFails: Story = {
	render: render({ saveFails: 1 }),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		await userEvent.click(find(top(canvasElement), '.tear-ticket-stub'))
		await waitFor(() => expect(log).toEqual(['set concert-0 tracking']))
		await waitFor(() => {
			expect(topArtist(canvasElement)).toBe(ACTS[0][0])
			expect(canvasElement.querySelectorAll('.pick-empty')).toHaveLength(3)
		})
		await waitFor(() =>
			expect(document.body.textContent).toContain('保存できませんでした'),
		)
		await settled(canvasElement)

		// Torn again, and saved this time: the stub stays.
		await userEvent.click(find(top(canvasElement), '.tear-ticket-stub'))
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[1][0]))
		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.pick-stub')).toHaveLength(1),
		)
	},
}

// @spec components/infrastructure/fan/web/route/timetable "The third stub"
export const ThirdStub: Story = {
	render: render({ marked: 2 }),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[2][0]))
		// A concert marked earlier cannot be taken back here.
		expect(canvasElement.querySelector('.pick-stub')).toBeNull()
		expect(heading(canvasElement)).toContain('1')
		await userEvent.click(find(top(canvasElement), '.tear-ticket-stub'))
		const share = await waitFor(() => {
			const button = find<HTMLButtonElement>(canvasElement, '.pick-share')
			expect(button.disabled).toBe(false)
			return button
		})
		expect(canvasElement.querySelector('img.pick-poster-image')).not.toBeNull()
		await userEvent.click(share)
		await waitFor(() => expect(log).toContain('share 1'))
		// The poster holds the two marked earlier and the one torn.
		expect(log).toContain('concerts 3')
		// 「もっと追加」 returns to the stack.
		await userEvent.click(find(canvasElement, '.pick-footer .pick-hint'))
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[3][0]))
	},
}

// @spec components/infrastructure/fan/web/route/timetable "Put a stub back"
export const PutBackTheLastTicket: Story = {
	render: render({ count: 1 }),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
		await userEvent.click(find(top(canvasElement), '.tear-ticket-stub'))
		// Nothing is left to offer, so the poster shows; the stack is still a
		// tap away, with the stub to take back.
		const more = await waitFor(() =>
			find<HTMLElement>(canvasElement, '.pick[data-view="poster"] .pick-hint'),
		)
		await userEvent.click(more)
		await userEvent.click(
			await waitFor(() => find<HTMLElement>(canvasElement, '.pick-stub')),
		)
		await waitFor(() => expect(topArtist(canvasElement)).toBe(ACTS[0][0]))
	},
}

/** Nothing left to offer: the poster of what the fan already marked. */
export const AllMarked: Story = {
	render: render({ count: 2, marked: 2 }),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(
				canvasElement.querySelector('img.pick-poster-image'),
			).not.toBeNull(),
		)
	},
}

export const NothingToOffer: Story = {
	render: render({ count: 0 }),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(canvasElement.querySelector('.pick-nothing')).not.toBeNull(),
		)
	},
}
