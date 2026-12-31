import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import {
	CustomElement,
	customElement,
	INode,
	Registration,
	resolve,
} from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { expectAriaTree } from '../../../.storybook/aria'
import { resolveColor } from '../../../.storybook/contrast'
import { hoverPointer } from '../../../.storybook/gestures'
import { noGuide } from '../../../.storybook/guide'
import { nextTask, seekMotion } from '../../../.storybook/motion'
import { capturePixels, expectScreenshot } from '../../../.storybook/screenshot'
import { scrollEnded } from '../../../.storybook/scroll-ended'
import { expectTargets } from '../../../.storybook/target-size'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { watchViewTransition } from '../../../.storybook/view-transition'
import { FakeFollowStore } from '../../../test/helpers/fake-follow-store'
import { IHistory } from '../../adapter/browser/history'
import { artistColor, artistHue } from '../../adapter/view/artist-colors'
import { HomeAreaSelector } from '../../components/home-area-selector/home-area-selector'
import { PageHelp } from '../../components/page-help/page-help'
import { StatePlaceholder } from '../../components/state-placeholder/state-placeholder'
import { StorageKeys } from '../../constants/storage-keys'
import type { FollowedArtist, Hype } from '../../entities/follow'
import type { FollowPlanTier } from '../../entities/follow-plan'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import {
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { IAuthService } from '../../services/auth-service'
import { IDockSlot } from '../../services/dock-slot'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IFollowStore } from '../../services/follow-store'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { IUserStore } from '../../services/user-store'
import { MyArtistsRoute } from './my-artists-route'

// A route story: every store and service the route resolves is a fake
// registered through `items`, so nothing reaches the network (AGENTS.md,
// "Route stories"). It renders the route's own layout, the scroll container
// and what sits above what, which no component story shows.

/**
 * Hype levels without a looping animation (Nearby and Away pulse), so a
 * screenshot of the list is deterministic.
 */
const STILL_HYPES: Hype[] = ['watch', 'home']

function follows(count: number, hypes: Hype[] = STILL_HYPES): FollowedArtist[] {
	return Array.from({ length: count }, (_, i) => ({
		artist: { id: `artist-${i + 1}`, name: `Artist ${i + 1}`, mbid: '' },
		hype: hypes[i % hypes.length],
	}))
}

/** The saves the faked follow store received, as `artistId:hype`. */
const saved: string[] = []

/** The usage events and the shares the faked services received. */
const captured: [string, unknown][] = []
const shared: ShareData[] = []

/** The launcher's actions the route registered last, so a story can invoke them. */
const fab = { actions: [] as MenuAction[] }

function items(
	count: number,
	{
		setHype = async () => {},
		hypes = STILL_HYPES,
		auth = { isAuthenticated: true },
		onboarding = { isOnboarding: false },
		tier = 'arena',
		listFollowed = async () => follows(count, hypes),
		router = { load: async (_path: string) => true },
	}: {
		setHype?: (artistId: string, hype: Hype) => Promise<void>
		hypes?: Hype[]
		auth?: { isAuthenticated: boolean }
		onboarding?: { isOnboarding: boolean }
		/** ARENA by default, so the remaining-follows card stays away. */
		tier?: FollowPlanTier
		listFollowed?: () => Promise<FollowedArtist[]>
		router?: { load: (path: string) => Promise<boolean> }
	} = {},
) {
	const plan = {
		tier,
		status: 'active',
		keptArtistIds: [],
		billingPageAvailable: tier !== 'liveHouse',
	}
	return [
		Registration.instance(IFollowPlanStore, {
			plan,
			ensureLoaded: async () => plan,
		}),
		Registration.instance(
			IFollowStore,
			new FakeFollowStore({
				listFollowed,
				setHype,
			}),
		),
		// The route names its view in the address; the canvas keeps its own.
		Registration.instance(IHistory, { replaceState: () => {} }),
		Registration.instance(IAuthService, auth),
		Registration.instance(IOnboardingService, onboarding),
		Registration.instance(IUserStore, {
			needsHome: false,
			currentHome: 'JP-13',
			saveHome: async () => {},
			currentDisplayName: null as string | null,
			async saveDisplayName(name: string | null) {
				this.currentDisplayName = name
			},
		}),
		Registration.instance(IActionMenuService, {
			register: (_owner: object, actions: MenuAction[]) => {
				fab.actions = actions
				return () => {}
			},
			hide: () => () => {},
		}),
		Registration.instance(INotificationPromptService, {
			pushState: async () => 'on',
		}),
		// Nothing to install here: the card is the sign-up card or none.
		Registration.instance(IPwaInstallService, {
			isOfferedInstalling: false,
			isIos: false,
			startInstall: async () => {},
		}),
		Registration.instance(IErrorBoundaryService, {}),
		Registration.instance(IAnalyticsService, {
			capture: (name: string, props: unknown) => {
				captured.push([name, props])
			},
		}),
		Registration.instance(IShareDevice, {
			navigator: {
				canShare: () => true,
				share: async (data?: ShareData) => {
					if (data) shared.push(data)
				},
			},
			download: () => {},
		}),
		Registration.instance(IRouter, router),
		noGuide,
	]
}

/** Stands in for the shell's dock, where the route docks its Done bar. */
@customElement({ name: 'story-dock', template: '<template></template>' })
class StoryDock {
	private readonly slot = resolve(IDockSlot)
	private readonly element = resolve(INode) as HTMLElement

	public attached(): void {
		this.slot.element = this.element
	}

	public detaching(): void {
		this.slot.element = null
	}
}

const register = [
	MyArtistsRoute,
	PageHelp,
	StatePlaceholder,
	HomeAreaSelector,
	StoryDock,
]

/**
 * The route in a frame of the given size, as a phone screen would hold it. The
 * frame is the shell's `<au-viewport>`, which gives a page its height and
 * scroll.
 */
function frame(width: number, height: number): string {
	return `<au-viewport data-frame style="display: grid; inline-size: ${width}px; block-size: ${height}px">
		<my-artists-route></my-artists-route>
	</au-viewport>
	<story-dock style="display: block; inline-size: ${width}px"></story-dock>`
}

const meta = {
	title: 'Routes/MyArtists',
	component: MyArtistsRoute,
	// The view and the kept-off artists are remembered on the device.
	beforeEach: () => {
		localStorage.removeItem(StorageKeys.myArtistsView)
		localStorage.removeItem(StorageKeys.tierExcluded)
	},
	parameters: {
		// The help sheet and the home sheet stay closed; the sheets have their
		// own stories.
		a11y: {
			config: {
				// The list body is a scroll container whose rows hold the radio
				// inputs, so it is reachable by keyboard; axe cannot see that
				// through the visually hidden inputs.
				rules: [{ id: 'scrollable-region-focusable', enabled: false }],
			},
		},
	},
} satisfies Meta<typeof MyArtistsRoute>

export default meta
type Story = StoryObj<typeof meta>

/**
 * Runs the router's `loading` hook on every route in the canvas (no router
 * runs here) and waits for `count` rows in total.
 */
/** The route's edit action, once the route has registered its actions. */
function editAction() {
	return waitFor(() => {
		const edit = fab.actions.find((a) => a.id === 'edit')
		if (edit?.kind !== 'command') throw new Error('no edit action')
		return edit
	})
}

async function rendered(canvasElement: HTMLElement, count: number) {
	for (const host of canvasElement.querySelectorAll('my-artists-route')) {
		await CustomElement.for<MyArtistsRoute>(host).viewModel.loading()
	}
	return waitFor(() => {
		const rows = canvasElement.querySelectorAll('.artist-row')
		if (rows.length !== count) throw new Error('rows not rendered yet')
		const thead = canvasElement.querySelector<HTMLElement>('thead')
		const tbody = canvasElement.querySelector<HTMLElement>('tbody')
		const scroller = canvasElement.querySelector<HTMLElement>('.artists-scroll')
		if (!thead || !tbody || !scroller) throw new Error('no table')
		return { thead, tbody, scroller, rows: [...rows] as HTMLElement[] }
	})
}

function centerX(el: Element): number {
	const r = el.getBoundingClientRect()
	return r.left + r.width / 2
}

/** Asserts each header label's center is within 1 px of its dots' centers. */
async function expectDotsUnderLabels(scope: Element): Promise<void> {
	const headers = [...scope.querySelectorAll('.hype-col-header')]
	await expect(headers).toHaveLength(4)
	for (const row of [...scope.querySelectorAll('.artist-row')].slice(0, 3)) {
		const dots = [...row.querySelectorAll('.hype-dot')]
		await expect(dots).toHaveLength(4)
		for (const [i, dot] of dots.entries()) {
			await expect(
				Math.abs(centerX(dot) - centerX(headers[i])),
			).toBeLessThanOrEqual(1)
		}
	}
}

/**
 * Points inside a box, inset by 1 px: its corners, its edge midpoints and its
 * center.
 */
function pointsIn(rect: DOMRect): Array<[number, number]> {
	const xs = [rect.left + 1, rect.left + rect.width / 2, rect.right - 1]
	const ys = [rect.top + 1, rect.top + rect.height / 2, rect.bottom - 1]
	return xs.flatMap((x) => ys.map((y): [number, number] => [x, y]))
}

/**
 * Asserts nothing is drawn over any header label: at every sampled point of
 * each label, the topmost element is that label's own header cell.
 */
async function expectLabelsUncovered(thead: HTMLElement): Promise<void> {
	const doc = thead.ownerDocument
	for (const cell of thead.querySelectorAll<HTMLElement>('.hype-col-header')) {
		for (const part of cell.querySelectorAll<HTMLElement>('small')) {
			for (const [x, y] of pointsIn(part.getBoundingClientRect())) {
				const hit = doc.elementFromPoint(x, y)
				await expect(cell.contains(hit)).toBe(true)
			}
		}
	}
}

/** A signed-in fan with 40 followed artists, on a 375 × 600 px screen. */
export const FortyArtists = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(40),
		}),
	play: async ({ canvasElement }) => {
		const { thead, scroller } = await rendered(canvasElement, 40)
		const table = canvasElement.querySelector<HTMLElement>('table')
		if (!table) throw new Error('no table')

		// @spec components/infrastructure/fan/web/route/my-artists "Header renders with 4 columns"
		const labels = [...thead.querySelectorAll('.hype-col-header')].map((th) =>
			th.textContent?.replace(/\s+/g, ''),
		)
		await expect(labels).toEqual([
			'👀Watch',
			'🔥Home',
			'🔥🔥Nearby',
			'🔥🔥🔥Away',
		])
		const widths = [...thead.querySelectorAll('.hype-col-header')].map(
			(th) => th.getBoundingClientRect().width,
		)
		await expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1)

		// @spec components/infrastructure/fan/web/route/my-artists "Header column alignment matches artist row dot positions"
		await expectDotsUnderLabels(canvasElement)

		// @spec components/infrastructure/fan/web/route/my-artists "Table semantics are kept"
		await expectAriaTree(
			table,
			`
			- table:
			  - rowgroup:
			    - row:
			      - columnheader "👀 Watch"
			      - columnheader "🔥 Home"
			      - columnheader "🔥🔥 Nearby"
			      - columnheader "🔥🔥🔥 Away"
			  - rowgroup:
			    - row:
			      - rowheader "Artist 1"
			      - cell
			      - cell
			      - cell
			      - cell
			`,
		)

		// @spec components/infrastructure/fan/web/route/my-artists "Header remains visible during scroll"
		const before = thead.getBoundingClientRect()
		await scrollEnded(scroller, () => {
			scroller.scrollTop = 300
		})
		await expect(scroller.scrollTop).toBe(300)
		const after = thead.getBoundingClientRect()
		await expect(after.top).toBe(before.top)
		await expect(after.left).toBe(before.left)
		await expectLabelsUncovered(thead)
		await expect(thead.hasAttribute('data-hype-header')).toBe(true)
		await expectScreenshot(scroller, 'my-artists-scrolled')
	},
} satisfies Story

/**
 * The fan removes an artist in edit mode while the list is scrolled: the
 * removed row's exit animation stays inside the list.
 */
export const RemoveWhileScrolled = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(40),
		}),
	play: async ({ canvasElement }) => {
		const { thead, scroller } = await rendered(canvasElement, 40)
		const edit = await editAction()
		// Entering edit mode is a view transition: until it ends, the header's
		// old snapshot is still fading out over what is captured below.
		const entering = watchViewTransition()
		edit.invoke()
		await (
			await entering
		).finished
		await waitFor(() =>
			expect(canvasElement.querySelector('.artist-remove-btn')).not.toBeNull(),
		)
		scroller.scrollTop = 300
		await waitFor(() => expect(scroller.scrollTop).toBe(300))

		// The first row whose top is inside the scrolled list.
		const listTop = thead.getBoundingClientRect().bottom
		const row = [
			...canvasElement.querySelectorAll<HTMLElement>('.artist-row'),
		].find((r) => r.getBoundingClientRect().top >= listTop)
		const remove = row?.querySelector<HTMLElement>('.artist-remove-btn')
		if (!remove) throw new Error('no visible row')
		// The header ends where the list begins; the capture stops 1 px short
		// so that it holds only the header.
		const headerOnly = { blockEndInset: 1 }
		const before = await capturePixels(thead, headerOnly)

		// @spec components/infrastructure/fan/web/route/my-artists "Header stays clear while a row animates out"
		// The view transition's snapshots are drawn above the page, where a hit
		// test cannot see them. Hold the transition at its first frame and
		// compare the header's pixels with those before the removal.
		const removing = watchViewTransition(() => {
			const found = document
				.getAnimations()
				.filter((a) =>
					(a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith(
						'::view-transition',
					),
				)
			for (const a of found) {
				a.pause()
				a.currentTime = 0
			}
			return found
		})
		await userEvent.click(remove)
		const { read: animations } = await removing
		await expect(animations.length).toBeGreaterThan(0)
		const during = await capturePixels(thead, headerOnly)
		for (const a of animations) a.finish()
		await expect(during).toBe(before)
		await expectLabelsUncovered(thead)
	},
} satisfies Story

/**
 * The header columns over the dots on a 320, a 375 and a 768 px wide screen.
 */
export const Widths = {
	parameters: {
		a11y: {
			config: {
				// Three routes side by side give three `main` landmarks; one
				// screen has one.
				rules: [
					{ id: 'scrollable-region-focusable', enabled: false },
					{ id: 'landmark-no-duplicate-main', enabled: false },
					{ id: 'landmark-unique', enabled: false },
				],
			},
		},
	},
	render: () =>
		defineAureliaStory({
			template: [320, 375, 768].map((w) => frame(w, 400)).join(''),
			register,
			items: items(5),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 15)
		// @spec components/infrastructure/fan/web/route/my-artists "Header column alignment matches artist row dot positions"
		for (const route of canvasElement.querySelectorAll('my-artists-route')) {
			await expectDotsUnderLabels(route)
		}
		// At 320 px the four dots still take a 48 px tap each, side by side
		// without overlap, and the artist name keeps room to be read.
		const narrow = canvasElement.querySelector('my-artists-route')
		if (!narrow) throw new Error('no route rendered')
		const firstRow = narrow.querySelector<HTMLElement>(
			'[data-artist-rows] .artist-row',
		)
		if (!firstRow) throw new Error('no artist row rendered')
		// @spec components/infrastructure/fan/web/route/my-artists "Each row offers the four levels"
		// @spec components/infrastructure/fan/web/global/design-tokens "Neighbouring controls"
		expectTargets(firstRow, '.hype-label')
		// The name on the left and the slider on its right, on one row: four
		// stops on a 2 px track, the active dot 14 px and the others 8 px.
		const nameCell = firstRow.querySelector('.artist-name-cell')
		const labels = [...firstRow.querySelectorAll('.hype-label')]
		if (!nameCell) throw new Error('no artist name cell rendered')
		await expect(labels).toHaveLength(4)
		const middle = (el: Element) => {
			const r = el.getBoundingClientRect()
			return r.top + r.height / 2
		}
		for (const label of labels) {
			await expect(
				Math.abs(middle(label) - middle(nameCell)),
			).toBeLessThanOrEqual(1)
			await expect(label.getBoundingClientRect().left).toBeGreaterThanOrEqual(
				nameCell.getBoundingClientRect().right,
			)
		}
		await expect(
			getComputedStyle(firstRow.querySelector('.artist-row-name') as Element)
				.textOverflow,
		).toBe('ellipsis')
		await expect(getComputedStyle(labels[0], '::before').height).toBe('2px')
		await Promise.all(
			document
				.getAnimations()
				.filter((a) => a instanceof CSSTransition)
				.map((a) => a.finished),
		)
		const dots = [...firstRow.querySelectorAll<HTMLElement>('.hype-dot')]
		await expect(dots.filter((d) => d.dataset.active === 'true')).toHaveLength(
			1,
		)
		for (const dot of dots) {
			const size = dot.dataset.active === 'true' ? 14 : 8
			await expect(dot.getBoundingClientRect().width).toBe(size)
			await expect(dot.getBoundingClientRect().height).toBe(size)
		}
		// The room left for the name's text in its cell (the cell less its
		// padding; the row has no colour dot before the name): five full-width
		// characters at 16 px, so a name like ヨルシカ shows whole with room
		// to spare.
		// The name column fits its content, so measure with a long name.
		const longName = firstRow.querySelector('.artist-row-name')
		if (!longName) throw new Error('no artist name rendered')
		longName.textContent = 'Official髭男dism'
		const cell = firstRow.querySelector<HTMLElement>('.artist-name-cell')
		if (!cell) throw new Error('no artist name cell rendered')
		await expect(cell.querySelector('.artist-row-indicator')).toBeNull()
		const style = getComputedStyle(cell)
		const room = () =>
			cell.getBoundingClientRect().width -
			Number.parseFloat(style.paddingInlineStart) -
			Number.parseFloat(style.paddingInlineEnd)
		await waitFor(() => expect(room()).toBeGreaterThanOrEqual(80), {
			timeout: 10_000,
		})
	},
} satisfies Story

/** The row of artist `id`, and the radio and dot of each of its levels. */
function hypeRow(root: ParentNode, id: string) {
	const row = [...root.querySelectorAll<HTMLElement>('.artist-row')].find((r) =>
		r.querySelector(`input[name="hype-${id}"]`),
	)
	if (!row) throw new Error(`no row for ${id}`)
	const levels = ['watch', 'home', 'nearby', 'away'] as const
	const labels = [...row.querySelectorAll<HTMLElement>('.hype-label')]
	return {
		row,
		radios: labels.map((l) => l.querySelector<HTMLInputElement>('input')),
		dots: labels.map((l) => l.querySelector<HTMLElement>('.hype-dot')),
		labelOf: (level: (typeof levels)[number]) => labels[levels.indexOf(level)],
		/** The level whose dot is the active one. */
		active: () =>
			levels[
				labels.findIndex(
					(l) =>
						l.querySelector<HTMLElement>('.hype-dot')?.dataset.active ===
						'true',
				)
			],
	}
}

/** The saves of artist-2 still waiting for the story to fail them. */
const failing: (() => void)[] = []

/**
 * A fan picks a hype level by tapping a dot of a row. The route accepts the
 * pick (the save succeeds) or reverts it (the save fails twice), and the dot
 * follows.
 */
export const PickingHypeLevels = {
	render: () => {
		saved.length = 0
		failing.length = 0
		return defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(2, {
				setHype: async (artistId, hype) => {
					saved.push(`${artistId}:${hype}`)
					// artist-2 cannot be saved.
					if (artistId === 'artist-2') {
						// Held until the story has seen the pick.
						await new Promise<void>((_, reject) => {
							failing.push(() => reject(new Error('save failed')))
						})
					}
				},
			}),
		})
	},
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 2)
		const table = canvasElement.querySelector<HTMLElement>('table')
		if (!table) throw new Error('no table')
		const changes: string[] = []
		table.addEventListener('change', (e) => {
			const input = e.target as HTMLInputElement
			changes.push(`${input.name}:${input.checked}`)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "A screen reader hears the levels"
		const fieldset = table.closest('fieldset')
		if (!fieldset) throw new Error('the table is not in a fieldset')
		const legend = fieldset.querySelector(':scope > legend')
		await expect(legend?.classList.contains('visually-hidden')).toBe(true)
		const first = hypeRow(canvasElement, 'artist-1')
		for (const label of [...first.row.querySelectorAll('.hype-label')]) {
			await expect(label.localName).toBe('label')
			const radio = label.querySelector<HTMLInputElement>(':scope > input')
			await expect(radio?.type).toBe('radio')
			await expect(radio?.classList.contains('visually-hidden')).toBe(true)
			await expect(radio?.name).toBe('hype-artist-1')
			await expect(label.querySelector(':scope > span.hype-dot')).not.toBeNull()
		}
		// Each radio carries its level as its model, and the radio of the
		// artist's current level is the checked one from the first display on.
		await expect(first.radios.map((r) => r?.checked)).toEqual([
			true,
			false,
			false,
			false,
		])
		await expect(first.active()).toBe('watch')

		// @spec components/infrastructure/fan/web/route/my-artists "A tap picks a level"
		// A dot is tapped.
		const picks: Array<{ id: string; level: string }> = []
		table.addEventListener('hype-changed', (e) => {
			const { artist, level } = (
				e as CustomEvent<{ artist: { artist: { id: string } }; level: string }>
			).detail
			picks.push({ id: artist.artist.id, level })
		})
		await userEvent.click(first.labelOf('nearby'))
		// The radio takes the tap natively, and its `change` event crosses the
		// custom element boundary up to the table.
		await expect(first.radios.map((r) => r?.checked)).toEqual([
			false,
			false,
			true,
			false,
		])
		await expect(changes).toEqual(['hype-artist-1:true'])
		// The row tells the page which artist and level, with a bubbling
		// `hype-changed` event, and the page handles it (it saves the pick).
		await expect(picks).toEqual([{ id: 'artist-1', level: 'nearby' }])
		await waitFor(() => expect(saved).toContain('artist-1:nearby'))

		// @spec components/infrastructure/fan/web/route/my-artists "A tap picks a level"
		// The route keeps the pick: the save succeeded, and the dot stays.
		await waitFor(() => expect(saved).toContain('artist-1:nearby'))
		await expect(first.active()).toBe('nearby')
		// The route has handled the save's success: a revert would be written.
		await nextTask()
		await expect(first.active()).toBe('nearby')
		await expect(first.radios[2]?.checked).toBe(true)

		// @spec components/infrastructure/fan/web/route/my-artists "Hype change fails"
		// The route reverts a pick whose save fails (after its one retry).
		const second = hypeRow(canvasElement, 'artist-2')
		await expect(second.active()).toBe('home')
		changes.length = 0
		await userEvent.click(second.labelOf('away'))
		await expect(second.active()).toBe('away')
		await expect(second.radios.map((r) => r?.checked)).toEqual([
			false,
			false,
			false,
			true,
		])
		// Fail the save, then its one retry.
		for (let attempt = 0; attempt < 2; attempt++) {
			await waitFor(() => expect(failing.length).toBeGreaterThan(attempt))
			failing[attempt]()
		}
		await waitFor(() => expect(second.active()).toBe('home'))
		// The previous level's radio is the checked one again, the tapped one
		// is not.
		await expect(second.radios.map((r) => r?.checked)).toEqual([
			false,
			true,
			false,
			false,
		])
		// The revert is a programmatic update: no second `change` event. One sent
		// by the revert, queued or not, has arrived by the next task.
		await nextTask()
		await expect(changes).toEqual(['hype-artist-2:true'])
		await expect(saved.filter((s) => s.startsWith('artist-2:'))).toEqual([
			'artist-2:away',
			'artist-2:away',
		])
	},
} satisfies Story

/**
 * Raising a level sends a burst of the artist's colour out from the chosen dot,
 * gone within 600 ms, with the row where it was. Lowering sends none, nor does
 * raising under reduced motion.
 */
export const RaisingFlashes = {
	tags: ['reduced-motion'],
	render: () =>
		defineAureliaStory({
			template: frame(375, 400),
			register,
			items: items(2),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 2)
		const { row, labelOf, active } = hypeRow(canvasElement, 'artist-2')
		const burst = () => row.querySelector<HTMLElement>('.hype-burst')
		const place = () => row.getBoundingClientRect().toJSON()
		const before = place()
		await expect(active()).toBe('home')

		await userEvent.click(labelOf('away'))
		await expect(active()).toBe('away')
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			// @spec components/infrastructure/fan/web/route/my-artists "Reduced motion"
			await expect(burst()).toBeNull()
			return
		}
		// @spec components/infrastructure/fan/web/route/my-artists "Raising to Away"
		const el = burst() as HTMLElement
		await expect(labelOf('away').contains(el)).toBe(true)
		const [animation] = el.getAnimations()
		await expect(
			animation.effect?.getComputedTiming().endTime,
		).toBeLessThanOrEqual(600)
		await seekMotion([animation], 0.3)
		const middle = (box: DOMRect) => [
			box.left + box.width / 2,
			box.top + box.height / 2,
		]
		const [x, y] = middle(el.getBoundingClientRect())
		const [cx, cy] = middle(labelOf('away').getBoundingClientRect())
		await expect(x).toBeCloseTo(cx, 0)
		await expect(y).toBeCloseTo(cy, 0)
		await expect(getComputedStyle(el).backgroundImage).toContain(
			resolveColor(el, 'var(--artist-accent)'),
		)
		await expect(place()).toEqual(before)
		animation.finish()
		await waitFor(() => expect(burst()).toBeNull())
		await expect(place()).toEqual(before)

		// @spec components/infrastructure/fan/web/route/my-artists "Lowering"
		await userEvent.click(labelOf('nearby'))
		await expect(active()).toBe('nearby')
		await expect(burst()).toBeNull()
	},
} satisfies Story

/**
 * The active dot's pulse follows the system preference. The story runs in
 * both Storybook projects (see MotionFollowsSystemPreference in the
 * TimetableGrid stories) and asserts the presentation of the one in use.
 */
export const HypeDotMotionFollowsSystemPreference = {
	tags: ['reduced-motion'],
	render: () =>
		defineAureliaStory({
			template: frame(375, 400),
			register,
			items: items(4, { hypes: ['watch', 'home', 'nearby', 'away'] }),
		}),
	play: async ({ canvasElement, globals }) => {
		// @spec components/infrastructure/fan/web/route/my-artists "Reduced motion stops the pulse"
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(typeof globals.reducedMotion).toBe('boolean')
			await expect(reduce).toBe(globals.reducedMotion)
		}
		await rendered(canvasElement, 4)
		const active = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'.hype-dot[data-active="true"]',
			),
		]
		await expect(active.map((d) => d.dataset.level)).toEqual([
			'watch',
			'home',
			'nearby',
			'away',
		])
		for (const dot of active) {
			const pulses =
				dot.dataset.level === 'nearby' || dot.dataset.level === 'away'
			// The pulse runs in the two highest levels, and only with motion.
			await expect(getComputedStyle(dot).animationName).toBe(
				pulses && !reduce ? 'dot-pulse' : 'none',
			)
			// The static border and glow stay either way.
			const style = getComputedStyle(dot)
			await expect(style.borderTopStyle).toBe('solid')
			if (dot.dataset.level !== 'watch') {
				await expect(style.boxShadow).not.toBe('none')
			}
		}
	},
} satisfies Story

/**
 * The active dot of each level, in the artist's own colour: a row per level.
 * Runs in the project without reduced motion, where the pulses play.
 */
export const ActiveDotByLevel = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 400),
			register,
			items: items(4, { hypes: ['watch', 'home', 'nearby', 'away'] }),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 4)
		const dotOf = (id: string) => {
			const dot = hypeRow(canvasElement, id).dots.find(
				(d) => d?.dataset.active === 'true',
			)
			if (!dot) throw new Error(`no active dot for ${id}`)
			return dot
		}
		/** What the browser makes of a box-shadow written with the dot's colour. */
		const shadow = (dot: HTMLElement, value: string) => {
			const probe = document.createElement('span')
			probe.style.boxShadow = value
			dot.append(probe)
			const resolved = getComputedStyle(probe).boxShadow
			probe.remove()
			return resolved
		}
		const tone = (alpha: string) => `oklch(from var(--_color) l c h / ${alpha})`

		// @spec components/infrastructure/fan/web/route/my-artists "Each level has its own look"
		// The level's name is the dot's `data-level`.
		const levels = ['watch', 'home', 'nearby', 'away']
		await expect(
			levels.map((_, i) => dotOf(`artist-${i + 1}`).dataset.level),
		).toEqual(levels)

		// WATCH: a 1px border in the outline-variant role, no glow.
		const watch = dotOf('artist-1')
		await expect(getComputedStyle(watch).boxShadow).toBe('none')
		await expect(getComputedStyle(watch).borderTopWidth).toBe('1px')
		await expect(getComputedStyle(watch).borderTopStyle).toBe('solid')
		await expect(getComputedStyle(watch).borderTopColor).toBe(
			resolveColor(watch, 'var(--md-sys-color-outline-variant)'),
		)
		await expect(getComputedStyle(watch).animationName).toBe('none')

		// HOME: a 1px border in the artist's colour, the dot at 40%, a soft glow.
		const home = dotOf('artist-2')
		const homeStyle = getComputedStyle(home)
		await expect(homeStyle.borderTopWidth).toBe('1px')
		await expect(homeStyle.borderTopStyle).toBe('solid')
		await expect(homeStyle.borderTopColor).toBe(
			resolveColor(home, 'var(--_color)'),
		)
		await expect(homeStyle.opacity).toBe('0.4')
		await expect(homeStyle.boxShadow).toBe(
			shadow(home, `0 0 8px ${tone('30%')}`),
		)
		await expect(homeStyle.animationName).toBe('none')

		// NEARBY: a 2px border, a wider glow, the gentle pulse.
		const nearby = dotOf('artist-3')
		const nearbyStyle = getComputedStyle(nearby)
		await expect(nearbyStyle.borderTopWidth).toBe('2px')
		await expect(nearbyStyle.borderTopColor).toBe(
			resolveColor(nearby, 'var(--_color)'),
		)
		await expect(nearbyStyle.boxShadow).toBe(
			shadow(nearby, `0 0 16px ${tone('50%')}`),
		)
		await expect(nearbyStyle.animationName).toBe('dot-pulse')

		// AWAY: a 2px border, two glows, the strong (faster) pulse.
		const away = dotOf('artist-4')
		const awayStyle = getComputedStyle(away)
		await expect(awayStyle.borderTopWidth).toBe('2px')
		await expect(awayStyle.borderTopColor).toBe(
			resolveColor(away, 'var(--_color)'),
		)
		await expect(awayStyle.boxShadow).toBe(
			shadow(away, `0 0 24px ${tone('60%')}, 0 0 48px ${tone('20%')}`),
		)
		await expect(awayStyle.animationName).toBe('dot-pulse')
		await expect(Number.parseFloat(awayStyle.animationDuration)).toBeLessThan(
			Number.parseFloat(nearbyStyle.animationDuration),
		)

		// The colour is the artist's own, from the deterministic generator.
		for (const [i, dot] of [home, nearby, away].entries()) {
			const name = `Artist ${i + 2}`
			await expect(resolveColor(dot, 'var(--_color)')).toBe(
				resolveColor(dot, artistColor('accent', artistHue(name))),
			)
		}
	},
} satisfies Story

/**
 * Hovering or pressing a hype dot shows a 40 px halo around it (a state layer
 * in the content colour at the shared hover opacity); at rest there is none.
 * The first dot's `::before` stays the track line.
 */
export const HypeDotHalo = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 400),
			register,
			items: items(2, { hypes: ['home', 'watch'] }),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 2)
		const label = canvasElement.querySelector<HTMLElement>('.hype-label')
		if (!label) throw new Error('no hype dot')
		const halo = () => getComputedStyle(label, '::after')
		await expect(Number.parseFloat(halo().opacity)).toBe(0)
		if (!(await hoverPointer(label))) return
		await waitFor(() =>
			expect(Number.parseFloat(halo().opacity)).toBeCloseTo(0.08, 2),
		)
		await expect(halo().width).toBe('40px')
		await expect(halo().height).toBe('40px')
		// The track line the first dot draws is untouched.
		await expect(getComputedStyle(label, '::before').height).toBe('2px')
	},
} satisfies Story

/**
 * Each hype radio is named for its artist and level ("Artist 1, Watch"), so a
 * screen reader reaching a dot knows whose level it sets.
 */
export const HypeRadiosNameTheArtist = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 400),
			register,
			items: items(2, { hypes: ['home', 'watch'] }),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 2)
		const names = [
			...canvasElement.querySelectorAll<HTMLInputElement>(
				'.artist-row:first-of-type input[type="radio"]',
			),
		].map((radio) =>
			(radio.closest('label')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
		)
		await expect(names).toHaveLength(4)
		await expect(names.every((n) => n.startsWith('Artist 1,'))).toBe(true)
	},
} satisfies Story

/** The keyframes of every animation on a view-transition pseudo-element. */
function transitionKeyframes(pseudo: string): ComputedKeyframe[][] {
	return document
		.getAnimations()
		.map((a) => a.effect as KeyframeEffect | null)
		.filter((e): e is KeyframeEffect => e?.pseudoElement === pseudo)
		.map((e) => e.getKeyframes())
}

/** Whether the pseudo-element fades: an opacity animation on it. */
const fades = (pseudo: string) =>
	transitionKeyframes(pseudo).some((frames) =>
		frames.some((k) => 'opacity' in k),
	)

/**
 * Edit mode and undo are View Transitions: entering edit mode cross-fades each
 * row's dots into its remove button and fades the Done bar in; undo fades the
 * restored row in at its old place while the rows below move down to make
 * room, with edit mode back on.
 */
export const EditModeAndUndoMotion = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(6),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 6)
		const edit = await editAction()

		// @spec components/infrastructure/fan/web/route/my-artists "Entering edit mode"
		const entering = watchViewTransition()
		edit.invoke()
		const enteringTransition = await entering
		const row = (n: number) => `artist-artist-${n}`
		for (const n of [1, 2, 3]) {
			// Old and new snapshots of the row both fade: a cross-fade.
			await expect(fades(`::view-transition-old(${row(n)})`)).toBe(true)
			await expect(fades(`::view-transition-new(${row(n)})`)).toBe(true)
		}
		await expect(fades('::view-transition-new(edit-action-bar)')).toBe(true)
		await waitFor(() =>
			expect(canvasElement.querySelector('.artist-remove-btn')).not.toBeNull(),
		)
		await enteringTransition.finished

		// Remove the second artist, then undo it.
		const removing = watchViewTransition()
		await userEvent.click(
			canvasElement.querySelectorAll<HTMLElement>('.artist-remove-btn')[1],
		)
		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.artist-row')).toHaveLength(5),
		)
		await (
			await removing
		).finished
		const host = canvasElement.querySelector('my-artists-route') as Element
		const route = CustomElement.for<MyArtistsRoute>(host)
			.viewModel as unknown as { undo(): void }

		// @spec components/infrastructure/fan/web/route/my-artists "Undo restores a row without a jump"
		const restoring = watchViewTransition()
		route.undo()
		const restoringTransition = await restoring
		// The restored row fades in (it has no old snapshot to fade out) ...
		await expect(fades(`::view-transition-new(${row(2)})`)).toBe(true)
		await expect(
			transitionKeyframes(`::view-transition-old(${row(2)})`),
		).toEqual([])
		// ... while the row below it moves down to make room.
		const below = transitionKeyframes(`::view-transition-group(${row(3)})`)
		const moves = below.some((frames) => {
			const transforms = frames.map((k) => String(k.transform))
			return new Set(transforms).size > 1
		})
		await expect(moves).toBe(true)
		// Edit mode is back on.
		await waitFor(() =>
			expect(canvasElement.querySelector('.artist-remove-btn')).not.toBeNull(),
		)
		await expect(canvasElement.querySelectorAll('.artist-row')).toHaveLength(6)
		await restoringTransition.finished
	},
} satisfies Story

/** Fakes a story changes while the route is on screen. */
const guest = { isAuthenticated: false }

/** The prompt card at the top of the list, or null. */
const promptCard = (root: HTMLElement) =>
	root.querySelector<HTMLElement>('.artists-scroll > prompt-card .prompt-card')

/** A guest after onboarding sees the sign-up card; signing up takes it away. */
export const GuestSignUpCard = {
	render: () => {
		guest.isAuthenticated = false
		return defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(3, { auth: guest }),
		})
	},
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		await waitFor(() => expect(promptCard(canvasElement)).not.toBeNull())
		// The card is the first item of the list, above the hype header.
		const card = promptCard(canvasElement) as HTMLElement
		const thead = canvasElement.querySelector<HTMLElement>('thead')
		if (!thead) throw new Error('no header')
		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
		await expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(
			thead.getBoundingClientRect().top,
		)
		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
		guest.isAuthenticated = true
		await waitFor(() => expect(promptCard(canvasElement)).toBeNull())
	},
} satisfies Story

/** Scrolling takes the card away and leaves the header at the top. */
export const GuestSignUpCardScrollsAway = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(40, { auth: { isAuthenticated: false } }),
		}),
	play: async ({ canvasElement }) => {
		const { thead, scroller } = await rendered(canvasElement, 40)
		await waitFor(() => expect(promptCard(canvasElement)).not.toBeNull())
		const card = promptCard(canvasElement) as HTMLElement
		await scrollEnded(scroller, () => {
			scroller.scrollTop = 400
		})
		const top = scroller.getBoundingClientRect().top
		// @spec components/infrastructure/fan/web/route/my-artists "Header takes the top once the card has scrolled away"
		await expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(top)
		await expect(thead.getBoundingClientRect().top).toBeCloseTo(top, 0)
		await expectLabelsUncovered(thead)
	},
} satisfies Story

/** A guest still onboarding sees the card once the list has loaded. */
export const GuestSignUpCardDuringOnboarding = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(3, {
				auth: { isAuthenticated: false },
				onboarding: { isOnboarding: true },
			}),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
		await waitFor(() => expect(promptCard(canvasElement)).not.toBeNull())
	},
} satisfies Story

/** A guest who follows no artist: the empty state, and no prompt card. */
export const GuestWithNoFollowedArtist = {
	globals: { viewport: { value: 'mobile1' } },
	render: () =>
		defineAureliaStory({
			template: frame(320, 600),
			register,
			items: items(0, { auth: { isAuthenticated: false } }),
		}),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector('my-artists-route') as Element
		const route = CustomElement.for<MyArtistsRoute>(host).viewModel
		await route.loading()
		// @spec components/infrastructure/fan/web/global/prompt-card "My Artists with no followed artist"
		await waitFor(() =>
			expect(canvasElement.textContent).toContain('まだ誰もフォローしてないね'),
		)
		// @spec components/infrastructure/fan/web/global/i18n "Empty My Artists in Japanese"
		await expect(canvasElement.textContent).toContain(
			'好きなアーティストを探して、ここに並べよう！',
		)
		await expect(
			canvasElement.querySelector('[data-testid="discover-link"]'),
		).toHaveTextContent('アーティストを探す')
		// A guest is offered the sign-up card; an empty list has nowhere for it.
		await expect(route.promptCard).toBe('sign_up')
		await tasksSettled()
		await expect(canvasElement.querySelector('prompt-card')).toBeNull()
	},
} satisfies Story

/**
 * The follow list could not be read: the page error with a retry, not the empty
 * state, which says that the fan follows no artist.
 */
export const LoadFailed = {
	globals: { viewport: { value: 'mobile1' } },
	render: () => {
		let reads = 0
		return defineAureliaStory({
			template: frame(320, 600),
			register,
			items: items(3, {
				listFollowed: async () => {
					reads++
					if (reads === 1) throw new Error('upstream connect error')
					return follows(3)
				},
			}),
		})
	},
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector('my-artists-route') as Element
		await CustomElement.for<MyArtistsRoute>(host).viewModel.loading()
		const canvas = within(canvasElement)
		// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
		const alert = await canvas.findByRole('alert')
		await expect(alert).toHaveTextContent(
			'フォロー中のアーティストを読み込めなかったよ。もう一度試してね',
		)
		await expect(alert).not.toHaveTextContent('upstream connect error')
		await expect(canvas.queryByTestId('discover-link')).toBeNull()
		await expect(canvas.queryByTestId('my-artists-swap')).toBeNull()
		await expect(fab.actions.map((a) => a.id)).not.toContain('edit')
		// Centred on the screen, as the empty state is.
		const area = (
			canvasElement.querySelector('main') as Element
		).getBoundingClientRect()
		const icon = (
			alert.querySelector('svg-icon') as Element
		).getBoundingClientRect()
		const retry = within(alert).getByRole('button')
		const above = icon.top - area.top
		const below = area.bottom - retry.getBoundingClientRect().bottom
		await expect(Math.abs(above - below)).toBeLessThanOrEqual(1)

		await userEvent.click(retry)

		await waitFor(() =>
			expect(canvasElement.querySelectorAll('.artist-row')).toHaveLength(3),
		)
		await expect(canvas.queryByRole('alert')).toBeNull()
	},
} satisfies Story

/** A signed-in fan who cannot install is shown no card. */
export const SignedInHasNoPromptCard = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(3),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		// @spec components/infrastructure/fan/web/global/prompt-card "Signed-in fan with the app installed"
		await expect(promptCard(canvasElement)).toBeNull()
	},
} satisfies Story

/** The remaining-follows card, once the route has loaded. */
function planCard(canvasElement: HTMLElement) {
	return canvasElement.querySelector<HTMLElement>(
		'[data-testid="my-artists-plan-card"]',
	)
}

/** A LIVE HOUSE fan who follows 28 artists: 2 remain. */
export const TwoFollowsRemaining = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(28, { tier: 'liveHouse' }),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 28)
		// @spec components/infrastructure/fan/web/route/my-artists "Two remaining"
		await waitFor(
			() =>
				expect(planCard(canvasElement)?.textContent).toContain(
					'あと2組フォローできるよ',
				),
			{ timeout: 10_000 },
		)
		await expect(planCard(canvasElement)?.textContent).toContain('プランを見る')
	},
} satisfies Story

/** A HALL fan who follows 30 artists: 20 remain, no card. */
export const PlentyRemaining = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(30, { tier: 'hall' }),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 30)
		// The fake plan is read at once, so the card's binding has nothing left
		// to wait for but the queued DOM writes.
		await tasksSettled()
		// @spec components/infrastructure/fan/web/route/my-artists "Plenty remaining"
		await expect(planCard(canvasElement)).toBeNull()
	},
} satisfies Story

const openedPaths: string[] = []

/** A LIVE HOUSE fan who follows 30 artists: none remain. */
export const NoFollowsRemaining = {
	render: () =>
		defineAureliaStory({
			template: frame(375, 600),
			register,
			items: items(30, {
				tier: 'liveHouse',
				router: {
					load: async (path: string) => {
						openedPaths.push(path)
						return true
					},
				},
			}),
		}),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 30)
		// @spec components/infrastructure/fan/web/route/my-artists "None remaining"
		await waitFor(
			() =>
				expect(planCard(canvasElement)?.textContent).toContain(
					'無料の LIVE HOUSE プランは30組まで',
				),
			{ timeout: 10_000 },
		)
		await expect(planCard(canvasElement)?.textContent).toContain(
			'フォローできる上限に達しました',
		)
		// @spec components/infrastructure/fan/web/route/my-artists "Card opens the Plan screen"
		openedPaths.length = 0
		await userEvent.click(
			canvasElement.querySelector(
				'[data-testid="my-artists-plan-card-action"]',
			) as HTMLElement,
		)
		await waitFor(() => expect(openedPaths).toEqual(['/settings/plan']))
	},
} satisfies Story

/** The route on a phone-sized screen, for a guest. */
function guestScreen(count: number, hypes: Hype[], width = 375, height = 600) {
	return defineAureliaStory({
		template: frame(width, height),
		register,
		items: items(count, { hypes, auth: { isAuthenticated: false } }),
	})
}

const shareButton = (root: HTMLElement) =>
	root.querySelector<HTMLButtonElement>('[data-testid="tier-share"]')

async function onTierView(root: HTMLElement): Promise<HTMLButtonElement> {
	const swap = root.querySelector<HTMLButtonElement>(
		'[data-testid="my-artists-swap"]',
	)
	if (!swap) throw new Error('no swap tile')
	await userEvent.click(swap)
	return waitFor(() => {
		const button = shareButton(root)
		if (!button) throw new Error('no share button')
		return button
	})
}

/** A guest with three artists sets one to Away and shares the tier list. */
export const GuestsFirstTierList = {
	render: () => guestScreen(3, ['nearby']),
	play: async ({ canvasElement }) => {
		captured.length = 0
		shared.length = 0
		const { rows } = await rendered(canvasElement, 3)
		// @spec components/infrastructure/fan/web/route/my-artists "The list view offers no share"
		await expect(shareButton(canvasElement)).toBeNull()
		await userEvent.click(
			rows[0].querySelectorAll<HTMLElement>('.hype-label')[3],
		)

		const button = await onTierView(canvasElement)
		await expect(button.textContent?.trim()).toBe('この Tier 表を Share')
		await waitFor(() => expect(button.disabled).toBe(false))

		// @spec components/infrastructure/fan/web/route/my-artists "Share from the Tier view"
		await userEvent.click(button)
		await expect(canvasElement.querySelector('share-preview')).toBeNull()
		await waitFor(() => expect(shared).toHaveLength(1))
		await expect(shared[0].files?.[0].type).toBe('image/png')
		await expect(shared[0].url).toContain('utm_campaign=tier')
		await expect(shared[0].text).toBe('#遠征Tier表')
		await waitFor(() =>
			expect(captured).toContainEqual([
				'tier.shared',
				{
					outcome: 'completed',
					artist_count: 3,
					excluded_count: 0,
					has_display_name: false,
				},
			]),
		)
	},
} satisfies Story

/** A guest names the image from beside the share button, then shares it. */
export const GuestNamesTheTierList = {
	render: () => guestScreen(3, ['nearby']),
	play: async ({ canvasElement }) => {
		captured.length = 0
		shared.length = 0
		await rendered(canvasElement, 3)
		const share = await onTierView(canvasElement)
		const name = within(canvasElement).getByTestId('tier-display-name')
		await expect(name.textContent?.trim()).toBe('ニックネームを入れる')

		// @spec components/infrastructure/fan/web/route/my-artists "Guest adds a name before sharing"
		await userEvent.click(name)
		const input = await within(canvasElement).findByTestId('display-name-input')
		await userEvent.type(input, 'りん')
		await userEvent.click(
			within(canvasElement).getByTestId('display-name-save'),
		)
		await waitFor(() => expect(name.textContent).toContain('りん'))
		await waitFor(() => expect(share.disabled).toBe(false))
		await userEvent.click(share)
		await waitFor(() => expect(shared).toHaveLength(1))
		await waitFor(() =>
			expect(captured).toContainEqual([
				'tier.shared',
				expect.objectContaining({ has_display_name: true }),
			]),
		)
	},
} satisfies Story

/** Every artist at Watch: the Tier view has nothing to put on the image. */
export const OnlyWatchArtists = {
	render: () => guestScreen(3, ['watch']),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		const button = await onTierView(canvasElement)

		// @spec components/infrastructure/fan/web/route/my-artists "Everyone kept off the image"
		await waitFor(() =>
			expect(rowNames(canvasElement, 'excluded')).toHaveLength(3),
		)
		await expect(button.disabled).toBe(true)

		// @spec components/infrastructure/fan/web/route/my-artists "The kept-off row has one label"
		// One label names the row and says what it does; nothing more is said under it.
		const row = canvasElement.querySelector('[data-tier-row="excluded"]')
		await expect(
			row?.querySelector('.tier-row-name')?.textContent?.trim(),
		).toBe('画像に載せない')
		await expect(row?.querySelector('.tier-row-desc')).toBeNull()
		await expect(
			canvasElement.querySelector('tier-view')?.textContent,
		).not.toContain('Hype はそのまま')
	},
} satisfies Story

/** Edit mode turns to the list view, which shares nothing. */
export const ShareHiddenWhileEditing = {
	render: () => guestScreen(3, ['home']),
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		await onTierView(canvasElement)

		// @spec components/infrastructure/fan/web/route/my-artists "Edit mode"
		const edit = await editAction()
		edit.invoke()
		await waitFor(() => expect(shareButton(canvasElement)).toBeNull())
		await expect(
			canvasElement.querySelector('[data-testid="tier-display-name"]'),
		).toBeNull()
		await expect(canvasElement.querySelector('.edit-action-bar')).not.toBeNull()
	},
} satisfies Story

const rowNames = (root: HTMLElement, row: string): string[] =>
	[...root.querySelectorAll(`[data-tier-row="${row}"] .tier-artist-name`)].map(
		(el) => el.textContent?.trim() ?? '',
	)

/**
 * The rows as drop targets on a 320 x 568 px screen with 30 artists: all four
 * are on screen at once, each between 64 and 120 px tall.
 */
export const TierViewDropTargetsOnASmallScreen = {
	render: () => guestScreen(30, ['nearby'], 320, 568),
	globals: { viewport: { value: 'mobile1' } },
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 30)
		const frameElement =
			canvasElement.querySelector<HTMLElement>('[data-frame]')
		if (!frameElement) throw new Error('no frame')
		const swap = canvasElement.querySelector<HTMLButtonElement>(
			'[data-testid="my-artists-swap"]',
		)
		if (!swap) throw new Error('no swap tile')
		await userEvent.click(swap)
		await waitFor(() =>
			expect(rowNames(canvasElement, 'nearby')).toHaveLength(30),
		)
		;(await editAction()).invoke()
		await waitFor(() =>
			expect(canvasElement.querySelector('.edit-action-bar')).not.toBeNull(),
		)
		const chip = canvasElement.querySelector<HTMLButtonElement>('.tier-artist')
		if (!chip) throw new Error('no artist')
		await userEvent.click(chip)

		// @spec components/infrastructure/fan/web/route/my-artists "Drop targets on a small screen"
		const view = canvasElement.querySelector<HTMLElement>('tier-view')
		await waitFor(() => expect(view?.hasAttribute('data-moving')).toBe(true))
		// The rows have closed into their drop targets.
		await transitionsEnded(canvasElement)
		await waitFor(async () => {
			const bands = [...canvasElement.querySelectorAll('.tier-band')]
			await expect(bands).toHaveLength(4)
			const screen = view?.getBoundingClientRect()
			for (const band of bands) {
				const box = band.getBoundingClientRect()
				await expect(box.height).toBeGreaterThanOrEqual(63)
				await expect(box.height).toBeLessThanOrEqual(121)
				await expect(box.top).toBeGreaterThanOrEqual((screen?.top ?? 0) - 1)
				await expect(box.bottom).toBeLessThanOrEqual((screen?.bottom ?? 0) + 1)
			}
		})
	},
} satisfies Story

/** The Tier view on a small phone: the swap tile, then a move by tapping. */
export const TierViewMoveByTapping = {
	render: () => guestScreen(3, ['nearby'], 320),
	globals: { viewport: { value: 'mobile1' } },
	play: async ({ canvasElement }) => {
		await rendered(canvasElement, 3)
		const frameElement =
			canvasElement.querySelector<HTMLElement>('[data-frame]')
		if (!frameElement) throw new Error('no frame')
		frameElement.style.inlineSize = '320px'
		const swap = canvasElement.querySelector<HTMLButtonElement>(
			'[data-testid="my-artists-swap"]',
		)
		if (!swap) throw new Error('no swap tile')
		await userEvent.click(swap)
		await waitFor(() =>
			expect(rowNames(canvasElement, 'nearby')).toHaveLength(3),
		)
		const chip = canvasElement.querySelector<HTMLButtonElement>('.tier-artist')
		if (!chip) throw new Error('no artist')
		const name = chip.textContent?.trim()

		// @spec components/infrastructure/fan/web/route/my-artists "Tapping a card outside edit mode"
		await userEvent.click(chip)
		await expect(chip.getAttribute('aria-pressed')).toBe('false')

		// @spec components/infrastructure/fan/web/route/my-artists "Entering edit mode on the Tier view"
		;(await editAction()).invoke()
		await waitFor(() =>
			expect(canvasElement.querySelector('.edit-action-bar')).not.toBeNull(),
		)
		await userEvent.click(chip)

		// @spec components/infrastructure/fan/web/route/my-artists "Tap selection on a small screen"
		const view = canvasElement.querySelector<HTMLElement>('tier-view')
		await waitFor(() => expect(view?.hasAttribute('data-moving')).toBe(true))
		await transitionsEnded(canvasElement)
		await expect(
			canvasElement.querySelector('[data-testid="tier-selected"]'),
		).not.toBeNull()
		const away = await waitFor(() => {
			const found = canvasElement.querySelector<HTMLButtonElement>(
				'[data-testid="tier-move-away"]',
			)
			if (!found) throw new Error('no move target')
			return found
		})
		await userEvent.click(away)

		await waitFor(() => expect(rowNames(canvasElement, 'away')).toEqual([name]))
		await expect(rowNames(canvasElement, 'nearby')).toHaveLength(2)
		await waitFor(() => expect(view?.hasAttribute('data-moving')).toBe(false))
	},
} satisfies Story
