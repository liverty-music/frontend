import { IRouterEvents } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { composite, contrast, resolveColor } from '../../../.storybook/contrast'
import { noGuide } from '../../../.storybook/guide'
import { nextPaint } from '../../../.storybook/motion'
import { scrollEnded, watchScrollRest } from '../../../.storybook/scroll-ended'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { artistHue } from '../../adapter/view/artist-colors'
import { BeamVarsCustomAttribute } from '../../custom-attributes/beam-vars'
import type { Concert, DateGroup, LaneType } from '../../entities/concert'
import { IActionMenuService } from '../../services/action-menu-service'
import { ActionMenu } from '../action-menu/action-menu'
import { ConcertCard } from './concert-card'
import { EDGE_REACH, TimetableGrid } from './timetable-grid'

let seq = 0
function ev(
	artistName: string,
	lane: LaneType,
	matched: boolean,
	date: string,
): Concert {
	seq += 1
	return {
		id: `ev-${seq}`,
		artistName,
		artistId: `artist-${seq}`,
		performers: [{ id: '', name: artistName }],
		venueName: 'Zepp DiverCity',
		locationLabel: '東京',
		date: new Date(date),
		startTime: '19:00',
		title: `${artistName} Live`,
		sourceUrl: 'https://example.com',
		isFirstParty: false,
		hypeLevel: lane === 'home' ? 'home' : lane === 'nearby' ? 'nearby' : 'away',
		matched,
		artistHue: artistHue(artistName),
	}
}

/**
 * Two date groups with matched cards across lanes. Multiple groups are required
 * because the sticky date separators only matter across a multi-group scroll,
 * and laser beams are generated one-per-matched-card.
 */
const DATE_GROUPS: DateGroup[] = [
	{
		label: '7月15日 (水)',
		dateKey: '2026-07-15',
		isFirstOfMonth: true,
		monthSeparatorLabel: '2026年7月',
		home: [ev('VAUNDY', 'home', true, '2026-07-15T19:00:00+09:00')],
		nearby: [
			ev('Mrs. GREEN APPLE', 'nearby', true, '2026-07-15T19:00:00+09:00'),
		],
		away: [ev('YOASOBI', 'away', false, '2026-07-15T19:00:00+09:00')],
	},
	{
		label: '7月18日 (土)',
		dateKey: '2026-07-18',
		isFirstOfMonth: false,
		monthSeparatorLabel: '',
		home: [ev('Aimer', 'home', true, '2026-07-18T18:00:00+09:00')],
		nearby: [],
		away: [ev('King Gnu', 'away', false, '2026-07-18T18:00:00+09:00')],
	},
]

/**
 * Enough date groups to push most of them out of the viewport — the condition the
 * off-screen beam guard needs, and the one a two-group fixture cannot create.
 */
const MANY_GROUPS: DateGroup[] = Array.from({ length: 20 }, (_, i) => {
	const day = 1 + i
	const date = `2026-08-${String(day).padStart(2, '0')}`
	return {
		label: `8月${day}日`,
		dateKey: date,
		isFirstOfMonth: i === 0,
		monthSeparatorLabel: i === 0 ? '2026年8月' : '',
		home: [ev('VAUNDY', 'home', true, `${date}T19:00:00+09:00`)],
		nearby: [ev('Aimer', 'nearby', true, `${date}T19:00:00+09:00`)],
		away: [ev('King Gnu', 'away', false, `${date}T19:00:00+09:00`)],
	}
})

/**
 * Groups of deliberately uneven height. Height is what the defect turned on: a
 * saved pixel offset only misses if the groups it counts past are not all the
 * size the browser guessed, so a list of identical groups would pass a broken
 * implementation.
 */
const UNEVEN_GROUPS: DateGroup[] = Array.from({ length: 30 }, (_, i) => {
	const day = 1 + i
	const date = `2026-09-${String(day).padStart(2, '0')}`
	const count = 1 + (i % 4)
	return {
		label: `9月${day}日`,
		dateKey: date,
		isFirstOfMonth: i === 0,
		monthSeparatorLabel: i === 0 ? '2026年9月' : '',
		home: Array.from({ length: count }, () =>
			ev('VAUNDY', 'home', true, `${date}T19:00:00+09:00`),
		),
		nearby: [],
		away: Array.from({ length: 1 + ((i + 2) % 3) }, () =>
			ev('King Gnu', 'away', false, `${date}T19:00:00+09:00`),
		),
	}
})

// Matched cards across both groups → expected laser-beam count.
const MATCHED_COUNT = DATE_GROUPS.flatMap((g) => [
	...g.home,
	...g.nearby,
	...g.away,
]).filter((e) => e.matched).length

/** The card a beam follows, matched by value rather than built into a selector. */
function cardFor(root: HTMLElement, timeline: string): HTMLElement | undefined {
	return [...root.querySelectorAll<HTMLElement>('[data-live-card]')].find(
		(card) => card.dataset.beamName === timeline,
	)
}

/**
 * Each beam is linked to its card: the host scopes the beam's timeline name,
 * the beam binds it as its `animation-timeline`, and the card declares it as
 * its `view-timeline`.
 */
async function expectBeamWiring(
	canvasElement: HTMLElement,
	beams: HTMLElement[],
): Promise<void> {
	const host = canvasElement.querySelector<HTMLElement>('timetable-grid')
	if (!host) throw new Error('timetable-grid not rendered')
	const scope = getComputedStyle(host).timelineScope

	for (const beam of beams) {
		const name = beam.dataset.beamTimeline ?? ''

		// The beam is not a descendant of its card, so the name must be scoped
		// on a common ancestor or the timeline silently fails to resolve.
		await expect(scope).toContain(name)
		await expect(getComputedStyle(beam).animationTimeline).toBe(name)

		const card = cardFor(canvasElement, name)
		if (!card) throw new Error(`no card for beam ${name}`)
		await expect(getComputedStyle(card).viewTimelineName).toBe(name)
	}
}

/**
 * What a screen reader gets: the dates as a list, each separator a date, and
 * each date's lanes as a list with one item for each lane shown. The lists name
 * `role="list"` themselves, since Safari drops the semantics of a list whose
 * markers are removed, and no browser engine here reproduces that.
 */
async function expectDatesAndLanesAsLists(
	canvasElement: HTMLElement,
	dateGroups: DateGroup[],
	lanes: number,
): Promise<void> {
	const dates = canvasElement.querySelector<HTMLElement>('.concert-scroll')
	if (!dates) throw new Error('concert-scroll not rendered')
	await expect(within(canvasElement).getAllByRole('list')).toContain(dates)
	await expect(dates).toHaveAttribute('role', 'list')

	// The list also holds rows that are not dates (the month jump, the empty
	// state): a date is an item with a separator.
	const items = within(dates)
		.getAllByRole('listitem')
		.filter((item) => item.querySelector(':scope > .date-separator'))
	await expect(items).toHaveLength(dateGroups.length)
	for (const [i, item] of items.entries()) {
		const date = item.querySelector('.date-separator > time')
		await expect(date).toHaveAttribute('datetime', dateGroups[i].dateKey)
		await expect(date).toHaveTextContent(dateGroups[i].label)

		const list = within(item).getByRole('list')
		await expect(list).toHaveAttribute('role', 'list')
		const laneItems = within(list).getAllByRole('listitem')
		await expect(laneItems).toHaveLength(lanes)
		await expect(laneItems.every((lane) => lane.parentElement === list)).toBe(
			true,
		)
	}
}

function highwayStory(dateGroups: DateGroup[], hideAway = false, beams = true) {
	return defineAureliaStory({
		// A sized grid host so the highway (block-size: 100%) lays out its lanes.
		template: `
			<div style="block-size: 560px; display: grid;">
				<timetable-grid date-groups.bind="dateGroups" show-beams.bind="beams" hide-away.bind="hideAway"></timetable-grid>
			</div>
		`,
		props: { dateGroups, hideAway, beams },
		register: [TimetableGrid, ConcertCard, BeamVarsCustomAttribute],
	})
}

/**
 * The layout contract the timetable rests on: every date group's lanes line up
 * with the stage header's columns. The lanes used to inherit those columns by
 * chaining `subgrid` from the root; each group now declares them itself so it
 * can carry containment, and this asserts the two definitions have not drifted.
 *
 * Checks a deep group as well as the first, because a drift that only shows up
 * after the initially-rendered rows is exactly what a viewport-scoped render
 * would hide.
 */
/**
 * Wait until the rows in view have been dealt in. The deal-in moves the cards
 * (a transform), so anything that measures where a card is reads it
 * once the rows are at rest. Rows out of view have not been triggered and are
 * not waited for.
 */
async function dealtIn(root: HTMLElement): Promise<void> {
	const scroll = root.querySelector<HTMLElement>('.concert-scroll')
	if (!scroll) throw new Error('concert-scroll not rendered')
	const dealIns = (el: Element) =>
		el
			.getAnimations({ subtree: true })
			.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
	// A row wholly in view is certainly dealt. Once those have started, the
	// triggers have been evaluated for every row at this position.
	await waitFor(() => {
		const box = scroll.getBoundingClientRect()
		const waiting = [...scroll.querySelectorAll<HTMLElement>('.date-group')]
			.filter((row) => {
				const at = row.getBoundingClientRect()
				return at.top >= box.top - 0.5 && at.bottom <= box.bottom + 0.5
			})
			.flatMap(dealIns)
			.filter((a) => a.playState === 'paused')
		expect(waiting).toHaveLength(0)
	})
	await Promise.all(
		dealIns(root)
			.filter((a) => a.playState === 'running')
			.map((a) => a.finished.catch(() => undefined)),
	)
}

/**
 * An element's layout box, without transforms: its position summed up the
 * offset-parent chain. The deal-in moves the cards with a transform, and rows
 * out of view hold its opening frame until they come into view, so a
 * transformed box says nothing about the columns.
 */
function layoutBox(el: HTMLElement): { left: number; width: number } {
	let left = 0
	for (
		let n: HTMLElement | null = el;
		n;
		n = n.offsetParent as HTMLElement | null
	) {
		left += n.offsetLeft + n.clientLeft
	}
	return { left, width: el.offsetWidth }
}

async function assertLanesAlignWithStageHeader(
	canvasElement: HTMLElement,
	expectedLanes: number,
	everyGroup = false,
) {
	const headers = [
		...canvasElement.querySelectorAll<HTMLElement>('.stage-header > span'),
	]
	await expect(headers.length).toBe(expectedLanes)

	const groups = [
		...canvasElement.querySelectorAll<HTMLElement>(
			'.concert-scroll > .date-group',
		),
	]
	const probes = everyGroup
		? groups
		: [groups[0], groups[groups.length - 1]].filter(Boolean)

	// Every group and lane is measured first and checked with one assertion:
	// an awaited assertion per lane (a few hundred for a long list) made the
	// story outlast the test timeout on a loaded runner.
	const problems: string[] = []
	for (const group of probes) {
		const key = group.dataset.dateKey ?? '?'
		const lanes = [...group.querySelectorAll<HTMLElement>('.lane')]
		if (lanes.length !== expectedLanes) {
			problems.push(`${key}: ${lanes.length} lanes`)
			continue
		}

		for (const [i, lane] of lanes.entries()) {
			const head = layoutBox(headers[i])
			const box = layoutBox(lane)
			// Offsets are whole pixels: a column of fractional width lands within
			// one of the header's.
			if (Math.abs(box.left - head.left) > 1) {
				problems.push(`${key} lane ${i}: left ${box.left} vs ${head.left}`)
			}
			if (Math.abs(box.width - head.width) > 1) {
				problems.push(`${key} lane ${i}: width ${box.width} vs ${head.width}`)
			}

			// A card must never spill past its lane — the visible symptom when the
			// column definition breaks.
			const card = lane.querySelector<HTMLElement>('.concert-card')
			if (card && card.offsetWidth > box.width) {
				problems.push(
					`${key} lane ${i}: card ${card.offsetWidth} > ${box.width}`,
				)
			}
		}
	}
	await expect(problems).toEqual([])
}

const meta = {
	title: 'TimetableGrid/TimetableGrid',
	component: TimetableGrid,
} satisfies Meta<typeof TimetableGrid>

export default meta
type Story = StoryObj<typeof meta>

/**
 * The three-lane timetable. Guards its layout contract: lanes line up with the
 * stage header, the date separators stay `position: sticky`, and one laser beam
 * renders per matched card of a built date.
 */
export const PopulatedTimetable = {
	render: () => highwayStory(DATE_GROUPS),
	play: async ({ canvasElement }) => {
		const groups = canvasElement.querySelectorAll<HTMLElement>(
			'.concert-scroll > .date-group',
		)
		// A short list fits in the window, so every date is built.
		await expect(groups.length).toBe(DATE_GROUPS.length)

		await assertLanesAlignWithStageHeader(canvasElement, 3)

		// @spec components/infrastructure/fan/web/global/timetable-grid "A date's concerts are in their stages' lanes"
		await expect(
			[...canvasElement.querySelectorAll('.stage-header > span')].map((span) =>
				span.textContent?.trim(),
			),
		).toEqual(['HOME', 'NEAR', 'AWAY'])
		for (const [i, group] of [...groups].entries()) {
			const date = group.querySelector<HTMLElement>('.date-separator')
			const lanes = group.querySelector<HTMLElement>('.lane-grid')
			if (!date || !lanes) throw new Error('date group not rendered')
			await expect(getComputedStyle(date).position).toBe('sticky')
			// The separator comes first, the lanes follow it.
			await expect(
				date.compareDocumentPosition(lanes) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy()
			const columns = [...lanes.querySelectorAll<HTMLElement>(':scope > .lane')]
			await expect(columns.map((lane) => lane.dataset.lane)).toEqual([
				'home',
				'near',
				'away',
			])
			await expect(
				columns.map(
					(lane) => lane.querySelectorAll(':scope > concert-card').length,
				),
			).toEqual([
				DATE_GROUPS[i].home.length,
				DATE_GROUPS[i].nearby.length,
				DATE_GROUPS[i].away.length,
			])
		}

		// @spec components/infrastructure/fan/web/global/timetable-grid "Festival-style color-coded STAGE headers"
		for (const span of canvasElement.querySelectorAll<HTMLElement>(
			'.stage-header > span',
		)) {
			const style = getComputedStyle(span)
			await expect(style.fontFamily.startsWith('Righteous')).toBe(true)
			await expect([
				style.fontSize,
				style.fontWeight,
				style.textTransform,
			]).toEqual(['24px', '400', 'uppercase'])
			await expect(style.color).toBe(
				resolveColor(span, 'var(--md-sys-color-surface)'),
			)
			await expect(style.backgroundColor).toBe(
				resolveColor(span, `var(--color-stage-${span.dataset.stage})`),
			)
			// Readable on every stage colour: 24 px is large text, 3:1 (WCAG 1.4.3).
			await expect(
				contrast(composite(style.backgroundColor), composite(style.color)),
			).toBeGreaterThanOrEqual(3)
		}

		// @spec components/infrastructure/fan/web/route/timetable "Viewport-scoping off-screen content does not regress sticky headers or shift layout"
		// Sticky date separators, alongside the lane alignment asserted above.
		const separator =
			canvasElement.querySelector<HTMLElement>('.date-separator')
		if (!separator) throw new Error('date-separator not rendered')
		await expect(getComputedStyle(separator).position).toBe('sticky')

		// Every card carries its artist's hue as a number: the colour identity
		// the card's gradients are drawn from.
		for (const card of canvasElement.querySelectorAll<HTMLElement>(
			'.concert-card',
		)) {
			const hue = card.style.getPropertyValue('--artist-hue').trim()
			await expect(Number.isFinite(Number.parseFloat(hue))).toBe(true)
		}

		// One laser beam per matched card of a built date.
		const beams = canvasElement.querySelectorAll('.laser-beam')
		await expect(beams.length).toBe(MATCHED_COUNT)
	},
} satisfies Story

/**
 * What each lane of the timetable holds and how its columns, accents and date
 * separators are drawn. Two date groups fill the lanes unevenly (one lane of
 * the second is empty), so a lane that shows another lane's concerts, or all of
 * them, fails.
 */
export const LanesAndDateSeparators = {
	render: () => highwayStory(DATE_GROUPS),
	play: async ({ canvasElement }) => {
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		const groups = [
			...scroll.querySelectorAll<HTMLElement>(':scope > .date-group'),
		]
		await expect(groups.length).toBe(DATE_GROUPS.length)

		/** The lane of `group` for `name`, with the cards it holds. */
		const laneOf = (group: HTMLElement, name: 'home' | 'near' | 'away') => {
			const lane = group.querySelector<HTMLElement>(
				`.lane[data-lane="${name}"]`,
			)
			if (!lane) throw new Error(`no ${name} lane`)
			const cards = [...lane.querySelectorAll<HTMLElement>('.concert-card')]
			return { lane, cards }
		}
		const names = (cards: HTMLElement[]) =>
			cards.map((c) => c.querySelector('.artist-name')?.textContent?.trim())

		// @spec components/infrastructure/fan/web/global/timetable-grid "Equal-width three-lane grid"
		for (const group of groups) {
			// The columns are three equal fractions of the row: three tracks of
			// one width, and each lane is one third of the timetable's width (the
			// list's own width, less its scrollbar).
			const tracks = getComputedStyle(group)
				.gridTemplateColumns.split(' ')
				// The computed value also lists the named lines around the tracks.
				.filter((t) => !t.startsWith('['))
			await expect(tracks).toHaveLength(3)
			await expect(new Set(tracks.map((t) => Number.parseFloat(t))).size).toBe(
				1,
			)
			for (const name of ['home', 'near', 'away'] as const) {
				const { lane } = laneOf(group, name)
				await expect(
					Math.abs(layoutBox(lane).width - scroll.clientWidth / 3),
				).toBeLessThanOrEqual(1)
			}
		}

		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 1 - HOME STAGE"
		// (The proto field `home` reaching this lane is checked where the
		// timetable is built: ConcertStore, "Lane 1 - HOME STAGE".)
		for (const [i, group] of groups.entries()) {
			const { lane, cards } = laneOf(group, 'home')
			await expect(names(cards)).toEqual(
				DATE_GROUPS[i].home.map((e) => e.artistName),
			)
			for (const card of cards) {
				// The artist name is the card's whole content here: no location
				// label, no second line to compete with it.
				await expect(card.textContent?.trim()).toBe(
					card.querySelector('.artist-name')?.textContent?.trim(),
				)
				await expect(card.querySelector('.location-label')).toBeNull()
				// Its size follows the lane it sits in: the lane is the container
				// (inline size), and the name is `8cqi` of it, between 14 and 32 px.
				const style = getComputedStyle(lane)
				await expect(style.containerType).toBe('inline-size')
				const inner =
					lane.clientWidth -
					Number.parseFloat(style.paddingInlineStart) -
					Number.parseFloat(style.paddingInlineEnd)
				const name = card.querySelector<HTMLElement>('.artist-name')
				if (!name) throw new Error('artist name not rendered')
				await expect(
					Math.abs(
						Number.parseFloat(getComputedStyle(name).fontSize) -
							Math.min(32, Math.max(14, inner * 0.08)),
					),
				).toBeLessThanOrEqual(0.5)
			}
		}

		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 2 - NEAR STAGE"
		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 3 - AWAY STAGE"
		// (The proto fields `nearby` and `away` reaching these lanes are checked
		// where the timetable is built: ConcertStore.)
		for (const [name, field, scenario] of [
			['near', 'nearby', 'Lane 2 - NEAR STAGE'],
			['away', 'away', 'Lane 3 - AWAY STAGE'],
		] as const) {
			for (const [i, group] of groups.entries()) {
				const { cards } = laneOf(group, name)
				const expected = DATE_GROUPS[i][field]
				await expect(names(cards)).toEqual(expected.map((e) => e.artistName))
				for (const [j, card] of cards.entries()) {
					// The artist name and the location label, the name the larger.
					const label = card.querySelector<HTMLElement>('.location-label')
					if (!label) throw new Error(`${scenario}: no location label`)
					await expect(label.textContent?.trim()).toBe(
						expected[j].locationLabel,
					)
					const nameEl = card.querySelector<HTMLElement>('.artist-name')
					if (!nameEl) throw new Error('artist name not rendered')
					await expect(
						Number.parseFloat(getComputedStyle(nameEl).fontSize),
					).toBeGreaterThan(Number.parseFloat(getComputedStyle(label).fontSize))
				}
			}
		}
		// The empty NEAR lane of the second date holds no card.
		await expect(laneOf(groups[1], 'near').cards).toHaveLength(0)

		// @spec components/infrastructure/fan/web/global/timetable-grid "Stage-colored lane accents"
		// Each lane's top edge: a 2 px line in its stage colour at 40% opacity.
		for (const name of ['home', 'near', 'away'] as const) {
			const { lane } = laneOf(groups[0], name)
			const style = getComputedStyle(lane)
			await expect(style.borderBlockStartWidth).toBe('2px')
			await expect(style.borderBlockStartStyle).toBe('solid')
			await expect(style.borderBlockStartColor).toBe(
				resolveColor(
					lane,
					`oklch(from var(--color-stage-${name}) l c h / 40%)`,
				),
			)
		}
		// The separators between lanes: a 1 px `outline-variant` line on the end
		// edge of every lane but the last.
		for (const name of ['home', 'near'] as const) {
			const { lane } = laneOf(groups[0], name)
			const style = getComputedStyle(lane)
			await expect(style.borderInlineEndWidth).toBe('1px')
			await expect(style.borderInlineEndStyle).toBe('solid')
			await expect(style.borderInlineEndColor).toBe(
				resolveColor(lane, 'var(--md-sys-color-outline-variant)'),
			)
		}
		await expect(
			getComputedStyle(laneOf(groups[0], 'away').lane).borderInlineEndWidth,
		).toBe('0px')

		// @spec components/infrastructure/fan/web/global/timetable-grid "Date separator gradient treatment"
		for (const group of groups) {
			const separator = group.querySelector<HTMLElement>('.date-separator')
			if (!separator) throw new Error('date-separator not rendered')
			const style = getComputedStyle(separator)
			// A left-to-right gradient from the HOME colour through NEAR to AWAY,
			// each at 10%: the same value as one drawn from the tokens here.
			const probe = document.createElement('div')
			probe.style.backgroundImage = `linear-gradient(to right, oklch(from var(--color-stage-home) l c h / 10%), oklch(from var(--color-stage-near) l c h / 10%), oklch(from var(--color-stage-away) l c h / 10%))`
			separator.append(probe)
			const expected = getComputedStyle(probe).backgroundImage
			probe.remove()
			await expect(expected).toContain('linear-gradient')
			await expect(style.backgroundImage).toBe(expected)
			// The date in the accent colour; the row sticks to the top of the
			// list, behind the one backdrop blur.
			const time = separator.querySelector<HTMLElement>('time')
			if (!time) throw new Error('date not rendered')
			await expect(getComputedStyle(time).color).toBe(
				resolveColor(time, 'var(--color-brand-accent)'),
			)
			await expect(style.position).toBe('sticky')
			await expect(style.insetBlockStart).toBe('0px')
			await expect(style.backdropFilter).toBe('blur(8px)')
		}
	},
} satisfies Story

/** A long timetable: 225 dates, the size of the reference account. */
const LONG_GROUPS: DateGroup[] = Array.from({ length: 225 }, (_, i) => {
	const d = new Date(Date.UTC(2026, 0, 1 + i))
	const date = d.toISOString().slice(0, 10)
	return {
		label: date,
		dateKey: date,
		isFirstOfMonth: d.getUTCDate() === 1,
		monthSeparatorLabel: '',
		home: [ev('VAUNDY', 'home', i % 5 === 0, `${date}T19:00:00+09:00`)],
		nearby: [ev('Aimer', 'nearby', false, `${date}T19:00:00+09:00`)],
		away: [],
	}
})

/**
 * The render-cost guard. It used to assert `content-visibility` on every date
 * group — which skipped style and layout for off-screen dates but still built
 * all of them. What bounds the cost now is the date window: of 225 loaded dates
 * only a window is built, and nothing is left for containment to skip.
 */
export const WindowedLongTimetable = {
	render: () => highwayStory(LONG_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "Festival-style color-coded STAGE headers"
		// The header stays at the top while the timetable scrolls: it sits
		// outside the scrolling list rather than being position: sticky.
		const stageHeader = canvasElement.querySelector(
			'.stage-header',
		) as HTMLElement
		const scroller = canvasElement.querySelector(
			'.concert-scroll',
		) as HTMLElement
		await expect(scroller.contains(stageHeader)).toBe(false)
		const top = stageHeader.getBoundingClientRect().top
		scroller.scrollTo({ top: 200, behavior: 'instant' })
		await expect(scroller.scrollTop).toBeGreaterThan(0)
		await expect(stageHeader.getBoundingClientRect().top).toBe(top)
		scroller.scrollTo({ top: 0, behavior: 'instant' })
		const groups = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'.concert-scroll > .date-group',
			),
		]
		await expect(groups.length).toBeGreaterThan(0)
		await expect(groups.length).toBeLessThanOrEqual(24)
		await expect(groups[0].dataset.dateKey).toBe(LONG_GROUPS[0].dateKey)

		for (const group of groups) {
			await expect(getComputedStyle(group).contentVisibility).not.toBe('auto')
		}

		// Beams exist only for matched concerts of built dates.
		const built = new Set(groups.map((g) => g.dataset.dateKey))
		const expected = LONG_GROUPS.filter((g) => built.has(g.dateKey)).flatMap(
			(g) => g.home.filter((e) => e.matched),
		).length
		await expect(canvasElement.querySelectorAll('.laser-beam').length).toBe(
			expected,
		)

		await assertLanesAlignWithStageHeader(canvasElement, 3)
	},
} satisfies Story

/**
 * Motion follows the fan's system preference. The story runs twice: in the
 * `storybook` project, where motion is allowed, and in the
 * `storybook-reduced-motion` project, whose browser requests reduced motion. It
 * reads the preference from the browser and asserts the matching presentation,
 * so the same story is valid in either context.
 *
 * Under Vitest each project also names the preference it emulates in the
 * `reducedMotion` global. The story first checks that the browser reports that
 * preference, so a project whose emulation silently stops working fails here
 * instead of passing both runs on the same branch.
 */
export const MotionFollowsSystemPreference = {
	tags: ['reduced-motion'],
	render: () => highwayStory(DATE_GROUPS),
	play: async ({ canvasElement, globals }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Reduced motion is respected"
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(typeof globals.reducedMotion).toBe('boolean')
			await expect(reduce).toBe(globals.reducedMotion)
		}

		const cards = [
			...canvasElement.querySelectorAll<HTMLElement>('.concert-card'),
		]
		await expect(cards.length).toBeGreaterThan(0)
		for (const card of cards) {
			// The press feedback, the shared state layer's fade, is the card's
			// only motion: the card itself does not move.
			await expect(getComputedStyle(card).transitionDuration).toBe('0s')
			await expect(getComputedStyle(card, '::before').transitionDuration).toBe(
				reduce ? '0s' : '0.1s',
			)
		}

		// @spec components/infrastructure/fan/web/global/timetable-grid "Card treatments hold still"
		// The matched and unmatched treatments never animate, and a matched card
		// keeps its full light (glow, beam, glowing name) in either preference.
		for (const card of cards) {
			await expect(getComputedStyle(card).animationName).toBe('none')
			await expect(getComputedStyle(card, '::before').animationName).toBe(
				'none',
			)
			await expect(getComputedStyle(card, '::after').animationName).toBe('none')
		}
		const matchedCards = cards.filter((card) =>
			card.hasAttribute('data-matched'),
		)
		await expect(matchedCards.length).toBeGreaterThan(0)
		for (const card of matchedCards) {
			await expect(getComputedStyle(card).boxShadow).not.toBe('none')
			await expect(getComputedStyle(card, '::after').maskImage).toContain(
				'radial-gradient',
			)
			const name = card.querySelector<HTMLElement>('.artist-name')
			if (!name) throw new Error('artist name not rendered')
			await expect(getComputedStyle(name).textShadow).not.toBe('none')
		}

		const beams = [
			...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
		]
		await expect(beams.length).toBe(MATCHED_COUNT)
		for (const beam of beams) {
			await expect(getComputedStyle(beam).animationName).toBe(
				reduce ? 'none' : 'beam-length',
			)
		}
	},
} satisfies Story

/**
 * Many groups in a short viewport. Dates outside the window are not built at
 * all, so there is nothing of theirs to style or lay out: the window's own
 * dates are in the document and rendered, and the dates past it are absent
 * until the fan scrolls toward them.
 */
export const OffScreenDatesNotBuilt = {
	render: () => highwayStory(MANY_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Off-screen timetable content is not styled or laid out eagerly"
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')

		const built = [
			...scroll.querySelectorAll<HTMLElement>(':scope > .date-group'),
		]
		// The story only proves anything if the list is longer than the window.
		await expect(MANY_GROUPS.length).toBeGreaterThan(built.length)
		await expect(built.length).toBeGreaterThan(0)

		const first = built[0].querySelector<HTMLElement>('.concert-card')
		if (!first) throw new Error('concert-card not rendered')
		await expect(first.checkVisibility()).toBe(true)

		// The last loaded date has no element at all, so it cannot contribute
		// style, layout or paint work.
		const last = MANY_GROUPS[MANY_GROUPS.length - 1].dateKey
		await expect(built.map((g) => g.dataset.dateKey)).not.toContain(last)
	},
} satisfies Story

/**
 * the Concerts view collapses the AWAY column to zero width, so the highway reads as
 * two lanes. The away header span and away lane leave the DOM while the named
 * grid areas stay intact. Storied separately because the flattened date group
 * repeats the root's column definition — if the two ever diverge, the two-lane
 * mode is where it shows first.
 */
export const HideAwayTwoLane = {
	render: () => highwayStory(DATE_GROUPS, true),
	play: async ({ canvasElement }) => {
		await assertLanesAlignWithStageHeader(canvasElement, 2)

		const away = canvasElement.querySelector('[data-lane="away"]')
		await expect(away).toBeNull()

		// @spec components/infrastructure/fan/web/global/timetable-grid "A screen reader reads dates and lanes as lists"
		await expectDatesAndLanesAsLists(canvasElement, DATE_GROUPS, 2)
	},
} satisfies Story

/**
 * Beams on. They are driven entirely by each anchor concert's view timeline, so
 * this asserts the wiring the CSS depends on: a scoped timeline name per beam on
 * the host, a matching `view-timeline` on the card — declared by the stylesheet
 * from the name the card carries — and `animation-timeline` on the beam. It deliberately does not assert beam geometry — that is now the
 * browser's job, and there is no script left to verify.
 */
/** The `[lightness, chroma, hue]` of every oklch colour in a computed value. */
function oklchs(value: string): number[][] {
	return [...value.matchAll(/oklch\(([\d.]+) ([\d.]+) ([\d.]+)/g)].map((m) =>
		m.slice(1).map(Number),
	)
}

/**
 * A beam is its card's light: its body is the card's fill, side by side, and
 * its two edges are the card's border.
 */
async function expectBeamColours(
	root: HTMLElement,
	beams: HTMLElement[],
): Promise<void> {
	for (const beam of beams) {
		const card = cardFor(root, beam.dataset.beamTimeline ?? '')
		if (!card) throw new Error('a beam has no card')
		const style = getComputedStyle(card)
		const body = oklchs(getComputedStyle(beam).backgroundImage)
		await expect(body).toEqual(oklchs(style.backgroundImage))
		for (const edge of ['::before', '::after']) {
			await expect(
				oklchs(getComputedStyle(beam, edge).backgroundColor),
			).toEqual(oklchs(style.borderTopColor))
		}
	}
}

/**
 * A timetable with no `show-beams` set. What a tap selects is heard on an
 * element around the grid.
 */
function screenStory(
	dateGroups: DateGroup[],
	onSelected: (event: CustomEvent) => void = () => {},
) {
	return defineAureliaStory({
		template: `
			<div style="block-size: 560px; display: grid;" event-selected.trigger="onSelected($event)">
				<timetable-grid date-groups.bind="dateGroups"></timetable-grid>
			</div>
		`,
		props: { dateGroups, onSelected },
		register: [TimetableGrid, ConcertCard, BeamVarsCustomAttribute],
	})
}

/**
 * The beams of a grid that is not told otherwise: from the top of the lanes
 * down to each matched card and to no other, moved by the scroll alone.
 */
export const BeamsByDefault = {
	render: () => screenStory(MANY_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "Matched cards on screen are lit"
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('timetable-grid not rendered')
		await dealtIn(canvasElement)

		const beams = [
			...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
		]
		await expect(beams.length).toBeGreaterThan(0)
		await expect(beams.length).toBe(
			canvasElement.querySelectorAll('.concert-card[data-matched]').length,
		)
		// One for each matched card, none for an unmatched one.
		await expect(beams.map((beam) => beam.dataset.beamTimeline).sort()).toEqual(
			[
				...canvasElement.querySelectorAll<HTMLElement>(
					'.concert-card[data-matched]',
				),
			]
				.map((card) => card.dataset.beamName)
				.sort(),
		)
		await expect(
			canvasElement.querySelectorAll('.concert-card:not([data-matched])'),
		).not.toHaveLength(0)

		// Per lit beam, how far its head is from the top of the lanes and its foot
		// from its card. Waited for: the foot meets a card once it is dealt in.
		const gaps = () => {
			const top = scroll.getBoundingClientRect().top
			return beams.flatMap((beam) => {
				const rect = beam.getBoundingClientRect()
				if (rect.height <= 1) return []
				const card = cardFor(canvasElement, beam.dataset.beamTimeline ?? '')
				if (!card) throw new Error('a beam has no card')
				return [
					Math.max(
						Math.abs(rect.top - top),
						Math.abs(rect.bottom - card.getBoundingClientRect().top),
					),
				]
			})
		}
		await waitFor(() => expect(gaps().length).toBeGreaterThan(0))
		await waitFor(() => expect(Math.max(...gaps())).toBeLessThan(1))

		// No script writes to a beam as the list scrolls. The callback keeps the
		// records: without it they are gone before the story can ask for them.
		const written: MutationRecord[] = []
		const writes = new MutationObserver((records) => written.push(...records))
		for (const beam of beams) {
			writes.observe(beam, { attributes: true })
		}
		const heights = () =>
			beams.map((beam) => beam.getBoundingClientRect().height)
		const before = heights()
		await scrollEnded(scroll, () =>
			scroll.scrollBy({ top: 120, behavior: 'instant' }),
		)
		await waitFor(() => expect(heights()).not.toEqual(before))
		written.push(...writes.takeRecords())
		writes.disconnect()
		await expect(written).toHaveLength(0)
	},
} satisfies Story

const onSelected = fn()

export const TappingSelectsTheConcert = {
	render: () => screenStory(DATE_GROUPS, onSelected),
	play: async ({ canvasElement }) => {
		onSelected.mockClear()
		await dealtIn(canvasElement)
		const card = canvasElement.querySelector<HTMLElement>(
			'[data-live-card][data-lane="nearby"]',
		)
		if (!card) throw new Error('no nearby card')
		await userEvent.click(card)
		// Heard outside the grid, so it bubbled up from it.
		await expect(onSelected).toHaveBeenCalledTimes(1)
		const event = onSelected.mock.calls[0][0] as CustomEvent<{
			event: Concert
		}>
		await expect(event.type).toBe('event-selected')
		await expect(event.detail.event).toEqual(DATE_GROUPS[0].nearby[0])
	},
} satisfies Story

/** Three dates, each with a different lane that has no concert. */
const ONE_LANE_EMPTY: DateGroup[] = (['home', 'nearby', 'away'] as const).map(
	(empty, i) => {
		const date = `2026-07-${15 + i}`
		const at = `${date}T19:00:00+09:00`
		return {
			label: `7月${15 + i}日`,
			dateKey: date,
			isFirstOfMonth: i === 0,
			monthSeparatorLabel: i === 0 ? '2026年7月' : '',
			home: empty === 'home' ? [] : [ev('VAUNDY', 'home', false, at)],
			nearby: empty === 'nearby' ? [] : [ev('Aimer', 'nearby', false, at)],
			away: empty === 'away' ? [] : [ev('King Gnu', 'away', false, at)],
		}
	},
)

export const DatesAndLanesReadAsLists = {
	render: () => highwayStory(DATE_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "A screen reader reads dates and lanes as lists"
		await expectDatesAndLanesAsLists(canvasElement, DATE_GROUPS, 3)
	},
} satisfies Story

export const EmptyLanes = {
	render: () => highwayStory(ONE_LANE_EMPTY),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "A lane without a concert shows a dash"
		const groups = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'.concert-scroll > .date-group',
			),
		]
		await expect(groups).toHaveLength(3)
		const dashes = groups.map((group) =>
			[...group.querySelectorAll<HTMLElement>('.lane')].map(
				(lane) => getComputedStyle(lane, '::after').content,
			),
		)
		const dash = '"—"'
		await expect(dashes).toEqual([
			[dash, 'none', 'none'],
			['none', dash, 'none'],
			['none', 'none', dash],
		])
	},
} satisfies Story

export const BeamsEnabled = {
	render: () => highwayStory(DATE_GROUPS),
	play: async ({ canvasElement }) => {
		const beams = [
			...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
		]
		await expect(beams.length).toBe(MATCHED_COUNT)
		await expectBeamWiring(canvasElement, beams)
	},
} satisfies Story

/**
 * One concert of a followed artist in each lane, each of them matched: every
 * lane carries a beam wired to its card, so a beam does not depend on the
 * lane its concert sits in.
 */
const EVERY_LANE: DateGroup[] = [
	{
		label: '7月15日 (水)',
		dateKey: '2026-07-15',
		isFirstOfMonth: true,
		monthSeparatorLabel: '2026年7月',
		home: [ev('VAUNDY', 'home', true, '2026-07-15T19:00:00+09:00')],
		nearby: [
			ev('Mrs. GREEN APPLE', 'nearby', true, '2026-07-15T19:00:00+09:00'),
		],
		// Hue 0, the one a "no hue" default would swallow.
		away: [
			{
				...ev('YOASOBI', 'away', true, '2026-07-15T19:00:00+09:00'),
				artistHue: 0,
			},
		],
	},
]

export const BeamsInEveryLane = {
	render: () => highwayStory(EVERY_LANE),
	play: async ({ canvasElement }) => {
		const beams = [
			...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
		]
		await expect(beams.length).toBe(3)
		await expectBeamWiring(canvasElement, beams)
		// @spec components/infrastructure/fan/web/global/timetable-grid "A laser beam has its card's colours"
		await expectBeamColours(canvasElement, beams)
		for (const lane of ['home', 'nearby', 'away']) {
			const card = canvasElement.querySelector<HTMLElement>(
				`[data-live-card][data-lane="${lane}"]`,
			)
			await expect(card?.dataset.matched).toBe('true')
			// The card names its beam, and that beam is one of the three.
			await expect(
				beams.some((b) => b.dataset.beamTimeline === card?.dataset.beamName),
			).toBe(true)
		}
	},
} satisfies Story

/**
 * Many groups in a short viewport. Two things must hold at once, and each is a
 * defect this component actually shipped.
 *
 * A beam must land on its card. The length was once derived from scroll progress
 * over the plain `cover` range against a viewport-sized overlay — two spans that
 * do not match the distance the beam covers — so it fell short near the top of
 * the screen and overshot near the bottom. It is exact now only because the
 * range and the overlay both describe that same distance, and either one drifting
 * back would show up here as a gap between the beam's foot and the card.
 *
 * A beam for a concert the fan has not reached must be dark. The animation once
 * carried `animation-fill-mode: both`, whose backwards fill held the opening
 * keyframe — the full-length beam — so every matched concert in the timetable lit
 * up at once.
 */
export const BeamsDarkOffScreen = {
	render: () => highwayStory(MANY_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "Only concerts on screen are lit"
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')

		// The beam lands where the card settles; measure once it has.
		await dealtIn(canvasElement)

		const edge = scroll.getBoundingClientRect()

		const beams = [
			...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
		]
		await expect(beams.length).toBeGreaterThan(10)

		let offScreen = 0
		let offScreenLit = 0
		let onScreenLit = 0
		for (const beam of beams) {
			const card = cardFor(canvasElement, beam.dataset.beamTimeline ?? '')
			if (!card) continue
			const box = card.getBoundingClientRect()
			const rect = beam.getBoundingClientRect()
			const lit = rect.height > 1

			if (box.top < edge.top || box.top > edge.bottom) {
				offScreen += 1
				if (lit) offScreenLit += 1
				continue
			}
			if (!lit) continue
			onScreenLit += 1

			// The beam's foot sits on the card's top edge. A tolerance of 1px is for
			// fractional layout — anything larger is the mapping having drifted.
			await expect(Math.abs(rect.bottom - box.top)).toBeLessThan(1)
		}

		// The story only proves anything if there is something off screen to prove
		// it about, and something on screen to measure.
		await expect(offScreen).toBeGreaterThan(5)
		await expect(offScreenLit).toBe(0)
		await expect(onScreenLit).toBeGreaterThan(0)
	},
} satisfies Story

/**
 * A lit beam follows its concert as the list scrolls, with no script measuring
 * a card to do it: it is shorter by what was scrolled, and no concert card's
 * box was read in between.
 */
export const BeamsTrackScroll = {
	render: () => highwayStory(MANY_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "Beams track scroll position without scripting"
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await dealtIn(canvasElement)
		const litBeam = () =>
			[...canvasElement.querySelectorAll<HTMLElement>('.laser-beam')].find(
				(b) => b.getBoundingClientRect().height > 1,
			)
		const first = litBeam()
		if (!first) throw new Error('no lit beam')
		const name = first.dataset.beamTimeline
		const heightOf = () =>
			[...canvasElement.querySelectorAll<HTMLElement>('.laser-beam')]
				.find((b) => b.dataset.beamTimeline === name)
				?.getBoundingClientRect().height ?? 0
		const before = heightOf()

		// Count every box read on a concert card from here on.
		let reads = 0
		let counting = false
		const original = Element.prototype.getBoundingClientRect
		Element.prototype.getBoundingClientRect = function (this: Element) {
			if (counting && this.matches('[data-live-card]')) reads++
			return original.call(this)
		}
		try {
			counting = true
			await scrollEnded(scroll, () =>
				scroll.scrollBy({ top: 120, behavior: 'instant' }),
			)
			// A fixed window on purpose, opened once the scroll's events have
			// been delivered: a handler that reads later (a debounce) does so
			// within it, and nothing reports a read that never comes.
			await new Promise((r) => setTimeout(r, 200))
			counting = false
		} finally {
			Element.prototype.getBoundingClientRect = original
		}
		// The beam followed its concert up the screen: shorter by the scroll.
		await expect(heightOf()).toBeLessThan(before - 50)
		// And nothing in the page measured a card to make that happen.
		await expect(reads).toBe(0)
	},
} satisfies Story

/**
 * Beams switched on while the timetable is displayed: the matched concerts
 * already on screen are lit in place, and no date group or concert card is
 * rebuilt.
 */
export const TurningBeamsOn = {
	render: () => highwayStory(DATE_GROUPS, false, false),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/timetable-grid "Turning beams on reaches the concerts already on screen"
		const host = canvasElement.querySelector<HTMLElement>('timetable-grid')
		if (!host) throw new Error('timetable-grid not rendered')
		const vm = CustomElement.for<TimetableGrid>(host).viewModel
		await ready(canvasElement)
		await expect(canvasElement.querySelectorAll('.laser-beam')).toHaveLength(0)

		// Tag the built nodes so a rebuild would show up as untagged nodes.
		const built = () => [
			...canvasElement.querySelectorAll<HTMLElement>(
				'.date-group, [data-live-card]',
			),
		]
		const tagged = new WeakSet<Element>(built())

		vm.showBeams = true
		await waitFor(() =>
			expect(canvasElement.querySelector('.laser-beam')).not.toBeNull(),
		)
		await expect(built().filter((el) => !tagged.has(el))).toHaveLength(0)

		// Lit in place: the beams follow the timelines the existing cards declare.
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		const edge = scroll.getBoundingClientRect()
		await waitFor(() => {
			const lit = [
				...canvasElement.querySelectorAll<HTMLElement>('.laser-beam'),
			].some((beam) => {
				const card = cardFor(canvasElement, beam.dataset.beamTimeline ?? '')
				const top = card?.getBoundingClientRect().top ?? Number.NaN
				return (
					beam.getBoundingClientRect().height > 1 &&
					top >= edge.top &&
					top <= edge.bottom
				)
			})
			if (!lit) throw new Error('no beam lit yet')
		})
		for (const card of canvasElement.querySelectorAll<HTMLElement>(
			'[data-live-card][data-matched]',
		)) {
			await expect(getComputedStyle(card).viewTimelineName).toBe(
				card.dataset.beamName,
			)
		}
	},
} satisfies Story

/**
 * Leaving the timetable deep in the list and coming back to the same date.
 *
 * Coming back destroys every group, and the window is then built around the
 * remembered date, so the dates above it do not exist yet and a saved pixel
 * offset would count past a different set of groups. What is saved is therefore
 * the date at the top edge, and the assertion is that the fan gets that date
 * back — not that some number round trips.
 */
export const ScrollAnchorSurvivesRerender = {
	render: () => highwayStory(UNEVEN_GROUPS),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector<HTMLElement>('timetable-grid')
		if (!host) throw new Error('timetable-grid not rendered')
		const vm = CustomElement.for<TimetableGrid>(host).viewModel
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')

		/** The window has finished growing toward both edges in reach. */
		const grown = async () => {
			await growsInReach(scroll, UNEVEN_GROUPS, 'top')
			await growsInReach(scroll, UNEVEN_GROUPS, 'bottom')
		}
		const topDateKey = () => {
			const edge = scroll.getBoundingClientRect().top
			for (const group of scroll.querySelectorAll<HTMLElement>(
				'[data-date-key]',
			)) {
				if (group.getBoundingClientRect().bottom > edge + 0.5) {
					return group.dataset.dateKey
				}
			}
			return undefined
		}

		// Scroll the way a fan does, a screen at a time, so the window grows the
		// way it does in use.
		for (let i = 1; i <= 8; i++) {
			await scrollEnded(scroll, () =>
				scroll.scrollTo({ top: i * scroll.clientHeight, behavior: 'instant' }),
			)
			await grown()
		}
		const left = topDateKey()
		await expect(left).toBeDefined()
		// Deep enough that the remembered date is not in the first window.
		await expect(scroll.scrollTop).toBeGreaterThan(1000)

		const saved = vm.scrollAnchor
		await expect(saved?.dateKey).toBe(left)

		// Leave and come back: every group element is destroyed and rebuilt, and
		// the window is built afresh around the remembered date — the way the
		// timetable hands it over on re-entry — so that date exists to land on.
		vm.dateGroups = []
		await waitFor(() => expect(builtKeys(canvasElement)).toHaveLength(0))
		vm.initialAnchor = saved ?? null
		vm.dateGroups = UNEVEN_GROUPS
		await waitFor(() => expect(builtKeys(canvasElement)).toContain(left))
		await grown()

		vm.scrollAnchor = saved
		await grown()

		await expect(topDateKey()).toBe(left)
	},
} satisfies Story

/**
 * The loading placeholder. A new visual state gets its own story per the repo's
 * story contract — and this one earns it, because its whole purpose is that the
 * swap to real concerts moves nothing: it is built from the timetable's own
 * structure, so its lanes must line up with the stage header exactly as real
 * content does.
 */
export const LoadingPlaceholder = {
	render: () =>
		defineAureliaStory({
			template: `
				<div style="block-size: 560px; display: grid;">
					<timetable-grid date-groups.bind="[]" loading.bind="true"></timetable-grid>
				</div>
			`,
			props: {},
			register: [TimetableGrid, ConcertCard, BeamVarsCustomAttribute],
		}),
	play: async ({ canvasElement }) => {
		// The frame is on screen while the concerts are not — that is the point.
		await expect(
			canvasElement.querySelectorAll('.stage-header > span'),
		).toHaveLength(3)

		const rows = [
			...canvasElement.querySelectorAll<HTMLElement>('.date-group-skeleton'),
		]
		await expect(rows.length).toBeGreaterThan(0)
		await assertLanesAlignWithStageHeader(canvasElement, 3)

		// Decorative only: it must not be announced, and it must not animate in —
		// animating a placeholder only delays the content it stands in for.
		for (const row of rows) {
			await expect(row.getAttribute('aria-hidden')).toBe('true')
			await expect(getComputedStyle(row).animationName).toBe('none')
		}

		// No real cards yet.
		await expect(canvasElement.querySelector('.concert-card')).toBeNull()
	},
} satisfies Story

/** Dates across three months, a few per month, every lane filled. */
const THREE_MONTHS: DateGroup[] = [
	['2026-11', 10],
	['2026-12', 10],
	['2027-01', 10],
].flatMap(([month, count]) =>
	Array.from({ length: count as number }, (_, i) => {
		const day = 1 + i * 3
		const date = `${month}-${String(day).padStart(2, '0')}`
		return {
			label: date,
			dateKey: date,
			isFirstOfMonth: i === 0,
			monthSeparatorLabel: i === 0 ? String(month) : '',
			home: [ev('VAUNDY', 'home', false, `${date}T19:00:00+09:00`)],
			nearby: [ev('Aimer', 'nearby', false, `${date}T19:00:00+09:00`)],
			away: [ev('King Gnu', 'away', false, `${date}T19:00:00+09:00`)],
		}
	}),
)

/** The timetable opened at `dateKey`, as on re-entry (null: the first date). */
function monthJumpStory(dateKey: string | null) {
	return defineAureliaStory({
		template: `
			<div style="block-size: min(560px, 100dvh); display: grid;">
				<timetable-grid date-groups.bind="dateGroups" initial-anchor.bind="anchor" show-beams.bind="false"></timetable-grid>
			</div>
		`,
		props: {
			dateGroups: THREE_MONTHS,
			anchor: dateKey === null ? null : { dateKey, offset: 0 },
		},
		register: [TimetableGrid, ConcertCard, BeamVarsCustomAttribute],
	})
}

/**
 * Waits until the timetable has built its first dates and painted them, so a
 * story reads it after its first layout.
 */
async function ready(root: HTMLElement): Promise<void> {
	await waitFor(() => expect(builtKeys(root).length).toBeGreaterThan(0), {
		timeout: 10_000,
	})
	await nextPaint()
}

/**
 * Waits for the window to grow toward an edge while that edge's marker is
 * within the observer's reach and dates remain beyond it. The growth is
 * reported after layout, later than `scrollend`, so the scroll ending does not
 * say the list has grown; a growth that never comes ends at the bound, with
 * the condition in the message.
 */
async function growsInReach(
	scroll: HTMLElement,
	groups: DateGroup[],
	edge: 'top' | 'bottom',
): Promise<void> {
	const built = () => [
		...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
	]
	const marker = () => {
		const markers = scroll.querySelectorAll<HTMLElement>('.window-edge')
		return edge === 'top' ? markers[0] : markers[markers.length - 1]
	}
	const nearEdge = () => {
		const box = scroll.getBoundingClientRect()
		const at = marker().getBoundingClientRect()
		return edge === 'top'
			? at.bottom > box.top - box.height * EDGE_REACH
			: at.top < box.bottom + box.height * EDGE_REACH
	}
	const end = () => (edge === 'top' ? built()[0] : built()[built().length - 1])
	const remain = () =>
		end()?.dataset.dateKey !==
		groups[edge === 'top' ? 0 : groups.length - 1].dateKey
	while (nearEdge() && remain()) {
		const was = end()?.dataset.dateKey
		await waitFor(() => expect(end()?.dataset.dateKey).not.toBe(was), {
			timeout: 10_000,
		})
	}
}

/** Which month-jump buttons are on screen: `prev`, `next`. */
function shownJumps(root: HTMLElement): string[] {
	return [...root.querySelectorAll<HTMLElement>('.month-jump-button')]
		.filter((b) => b.checkVisibility())
		.map((b) => b.dataset.direction ?? '')
}

/**
 * Month jump, before the fan scrolls: the list is at its top, and a browser
 * that can tell (Chromium here) shows neither button.
 */
export const MonthJumpBeforeScrolling = {
	render: () => monthJumpStory(null),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Not shown before the fan scrolls"
		await ready(canvasElement)
		await expect(CSS.supports('container-type: scroll-state')).toBe(true)
		await expect(shownJumps(canvasElement)).toEqual([])

		// One small scroll and the capsule is there, with only the next month:
		// the list starts in its first month.
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await scrollEnded(scroll, () =>
			scroll.scrollTo({ top: 40, behavior: 'instant' }),
		)
		await waitFor(() => expect(shownJumps(canvasElement)).toEqual(['next']))

		// The icon-only button shows its name as a tooltip on hover and focus.
		const [next] = [
			...canvasElement.querySelectorAll<HTMLElement>('.month-jump-button'),
		].filter((b) => b.dataset.direction === 'next')
		await expect(next.title).not.toBe('')
		await expect(next.title).toBe(next.getAttribute('aria-label'))
	},
} satisfies Story

/** Month jump in a middle month: both directions. */
export const MonthJumpBoth = {
	render: () => monthJumpStory('2026-12-07'),
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		await waitFor(() =>
			expect(shownJumps(canvasElement)).toEqual(['prev', 'next']),
		)

		// Each button is named with its own target month.
		const [prev, next] =
			canvasElement.querySelectorAll<HTMLElement>('.month-jump-button')
		await expect(prev.getAttribute('aria-label')).toBe('11月へ移動')
		await expect(next.getAttribute('aria-label')).toBe('1月へ移動')

		// The capsule stands clear of where the FAB rises into the list.
		const capsule = canvasElement.querySelector<HTMLElement>(
			'.month-jump-capsule',
		)
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!capsule || !scroll) throw new Error('capsule not rendered')
		const gap =
			scroll.getBoundingClientRect().bottom -
			capsule.getBoundingClientRect().bottom
		await expect(gap).toBeGreaterThanOrEqual(32)

		// It fades in and out rather than appearing and vanishing at once: an
		// opacity transition with `display` flipped after the exit.
		const style = getComputedStyle(capsule)
		await expect(style.transitionProperty).toContain('opacity')
		await expect(style.transitionProperty).toContain('display')
		await expect(style.transitionBehavior).toContain('allow-discrete')
	},
} satisfies Story

/** Month jump in the last month: previous only. */
export const MonthJumpPreviousOnly = {
	render: () => monthJumpStory('2027-01-10'),
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		await waitFor(() => expect(shownJumps(canvasElement)).toEqual(['prev']))
	},
} satisfies Story

/** Month jump in the first month, after a scroll: next only. */
export const MonthJumpNextOnly = {
	render: () => monthJumpStory('2026-11-07'),
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		await waitFor(() => expect(shownJumps(canvasElement)).toEqual(['next']))

		// @spec components/infrastructure/fan/web/route/timetable "Named for assistive technology"
		// A November date at the top: the next-month button, icon-only, is
		// named for December in the active language (the stories run in
		// Japanese).
		const next = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="next"]',
		)
		await expect(next?.getAttribute('aria-label')).toBe('12月へ移動')
		await expect(next?.textContent?.trim()).toBe('')
	},
} satisfies Story

/**
 * A jump in the real component: the next month's first date lands at the top,
 * and the previous-month button then leads back.
 */
export const MonthJumpMoves = {
	tags: ['reduced-motion'],
	render: () => monthJumpStory('2026-11-07'),
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		await ready(canvasElement)
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		const topKey = () => {
			const edge = scroll.getBoundingClientRect().top
			return [...scroll.querySelectorAll<HTMLElement>('[data-date-key]')].find(
				(g) => g.getBoundingClientRect().bottom > edge + 0.5,
			)?.dataset.dateKey
		}
		// The jump starts a smooth scroll: wait for the list to come to rest at
		// the date it was sent to (`scrollend`, with the date at the top), not
		// for a fixed time. Started before the click, so no event is missed.
		const rest = watchScrollRest(scroll)
		const settled = async (key: string) => {
			await waitFor(
				() => {
					expect(topKey()).toBe(key)
					expect(rest.atRest).toBe(true)
				},
				{ timeout: 10_000 },
			)
		}

		const next = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="next"]',
		)
		if (!next) throw new Error('no next-month button')
		const nextAt = next.getBoundingClientRect().left
		const historyLength = history.length
		const url = location.href
		next.click()
		if (reduce) {
			// @spec components/infrastructure/fan/web/route/timetable "Reduced motion"
			// One frame later the target is already at the top: no scrolling there.
			await nextPaint()
			await expect(topKey()).toBe('2026-12-01')
			// The jump adds no history entry and leaves the address alone.
			await expect(history.length).toBe(historyLength)
			await expect(location.href).toBe(url)
		}
		await settled('2026-12-01')
		await expect(topKey()).toBe('2026-12-01')
		// The previous-month button has appeared beside it, and the next-month
		// button is still where the fan tapped it. The buttons follow the scroll's
		// end in a render of their own, after the rest this story waited for.
		await waitFor(
			() => expect(shownJumps(canvasElement)).toEqual(['prev', 'next']),
			{ timeout: 10_000 },
		)
		await expect(
			Math.abs(next.getBoundingClientRect().left - nextAt),
		).toBeLessThanOrEqual(0.5)

		const prev = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="prev"]',
		)
		prev?.click()
		await settled('2026-11-01')
		await expect(topKey()).toBe('2026-11-01')
		// Back at the first loaded date the list is at its top again, and the
		// capsule stays, with the next-month button the fan came back with.
		await expect(scroll.scrollTop).toBe(0)
		await waitFor(() => expect(shownJumps(canvasElement)).toEqual(['next']), {
			timeout: 10_000,
		})
		rest.stop()
	},
} satisfies Story

/**
 * A `scrollend` that is not the jump's own can arrive while the jump scrolls:
 * the instant placement before the smooth scroll sends one, and under load it
 * can come after the frame in which the component starts taking `scrollend`s
 * for the jump (the same goes for one left over from an earlier scroll). It
 * must not end the jump: the list lands on the month's first date, and the
 * window does not grow in the middle of the jump's scroll.
 */
export const MonthJumpIgnoresAnEarlierScrollEnd = {
	render: () => monthJumpStory('2026-11-07'),
	play: async ({ canvasElement }) => {
		await ready(canvasElement)
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		if (getComputedStyle(scroll).scrollBehavior !== 'smooth') return
		const topKey = () => {
			const edge = scroll.getBoundingClientRect().top
			return [...scroll.querySelectorAll<HTMLElement>('[data-date-key]')].find(
				(g) => g.getBoundingClientRect().bottom > edge + 0.5,
			)?.dataset.dateKey
		}
		const next = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="next"]',
		)
		if (!next) throw new Error('no next-month button')
		const rest = watchScrollRest(scroll)
		// The jump's smooth scroll is held back, so the list is certainly short
		// of the month when a `scrollend` that is not its own arrives. A browser
		// left to run it may finish in one frame.
		const scrollTo = scroll.scrollTo
		let smooth: ScrollToOptions | undefined
		scroll.scrollTo = ((options: ScrollToOptions) => {
			if (options.behavior === 'auto') smooth = options
			else scrollTo.call(scroll, options)
		}) as typeof scroll.scrollTo
		next.click()
		scroll.scrollTo = scrollTo
		if (!smooth) throw new Error('the jump asked for no smooth scroll')
		// The component takes a `scrollend` as the jump's from the next frame on
		// and reports nothing when it starts to. Its frame callback was asked for
		// first, so it has run by now.
		await nextPaint()
		await expect(topKey(), 'the jump has not landed').not.toBe('2026-12-01')
		scroll.dispatchEvent(new Event('scrollend'))
		scroll.scrollTo(smooth)
		await waitFor(
			() => {
				expect(topKey(), 'the list lands on the next month').toBe('2026-12-01')
				expect(rest.atRest, 'the list is at rest').toBe(true)
			},
			{ timeout: 10_000 },
		)
		rest.stop()
	},
} satisfies Story

/**
 * Rows for the deal-in: two cards on HOME, one on NEAR, two on AWAY, and
 * every third row with an empty AWAY lane.
 */
const DEAL_GROUPS: DateGroup[] = Array.from({ length: 120 }, (_, i) => {
	const d = new Date(Date.UTC(2026, 0, 1 + i))
	const date = d.toISOString().slice(0, 10)
	const at = `${date}T19:00:00+09:00`
	return {
		label: date,
		dateKey: date,
		isFirstOfMonth: d.getUTCDate() === 1,
		monthSeparatorLabel: '',
		home: [ev('VAUNDY', 'home', false, at), ev('YOASOBI', 'home', false, at)],
		nearby: [ev('Aimer', 'nearby', false, at)],
		away:
			i % 3 === 2
				? []
				: [ev('LiSA', 'away', false, at), ev('Ado', 'away', false, at)],
	}
})

/**
 * The deal-in of date rows. The story runs in both storybook projects and
 * asserts the motion that matches the browser's preference: with motion, each
 * concert card of a row runs one 800 ms animation when the row comes into
 * view, started 100 ms after the card above it in its lane and 100 ms per
 * lane (HOME, NEAR, AWAY); the lanes' frames and the empty-lane mark do not
 * move. Under reduced motion, nothing moves.
 *
 * Also run on a grown window: `sibling-index()` counts only the cards of one
 * lane, so rows added while scrolling get the same steps as the first ones
 * (the removed reveal counted rows and capped every later row at the same
 * delay).
 */
export const DealIn = {
	tags: ['reduced-motion'],
	render: () => highwayStory(DEAL_GROUPS),
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')

		/** Every deal-in animation of a row, as its target and timing. */
		const rowAnimations = (row: HTMLElement) =>
			row
				.getAnimations({ subtree: true })
				.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
				.map((a) => {
					const effect = a.effect as KeyframeEffect
					return {
						target: effect.target as HTMLElement,
						pseudo: effect.pseudoElement,
						timing: effect.getComputedTiming(),
					}
				})
		/**
		 * The first row at or below the top of the list, which is in view and
		 * has three filled lanes, and the next row with an empty lane (its
		 * timing is set whether or not it has come into view yet).
		 */
		const rowsInView = () => {
			const edge = scroll.getBoundingClientRect().top
			const rows = [
				...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
			].filter((g) => g.getBoundingClientRect().top >= edge - 0.5)
			const full = rows.find((g) => !g.querySelector('[data-empty="true"]'))
			const empty = rows.find((g) => g.querySelector('[data-empty="true"]'))
			if (!full || !empty) throw new Error('rows not built')
			return { full, empty }
		}

		const check = async (full: HTMLElement, empty: HTMLElement) => {
			const all = [...rowAnimations(full), ...rowAnimations(empty)]
			// @spec components/infrastructure/fan/web/global/timetable-grid "Reduced motion"
			if (reduce) {
				await expect(all).toEqual([])
				return
			}
			// Only the concert cards move: not the lanes, their frames or the
			// empty-lane mark.
			await expect(
				all.every((a) => a.target.localName === 'concert-card'),
			).toBe(true)
			await expect(all.every((a) => a.pseudo === null)).toBe(true)

			// @spec components/infrastructure/fan/web/global/timetable-grid "Scrolling down"
			// @spec components/infrastructure/fan/web/global/timetable-grid "Cards in one lane"
			// Per lane (HOME, NEAR, AWAY), each card's start: one step per card
			// down the lane, one step per lane.
			const delays = (row: HTMLElement) =>
				[...row.querySelectorAll<HTMLElement>('.lane')].map((lane) =>
					[...lane.querySelectorAll<HTMLElement>('concert-card')].map(
						(card) => {
							const a = rowAnimations(row).filter((x) => x.target === card)
							return a.length === 1
								? Math.round(Number(a[0].timing.delay))
								: `${a.length} animations`
						},
					),
				)
			await expect(delays(full)).toEqual([[0, 100], [100], [200, 300]])
			await expect(delays(empty)).toEqual([[0, 100], [100], []])
			for (const a of all) await expect(a.timing.duration).toBe(800)

			// The cards turn in the row's perspective, not flat: at the first
			// frame, the depth (translateZ) shrinks the card's box, which it
			// would not if a lane flattened its cards.
			const card = full.querySelector<HTMLElement>('concert-card')
			const lane = card?.parentElement
			const motion = card
				?.getAnimations()
				.find((x) => (x as CSSAnimation).animationName === 'deal-in')
			if (!card || !lane || !motion) throw new Error('no dealt card')
			const at = motion.currentTime
			motion.pause()
			motion.currentTime = Number(motion.effect?.getTiming().delay ?? 0)
			const inDepth = card.getBoundingClientRect().height
			lane.style.transformStyle = 'flat'
			const flat = card.getBoundingClientRect().height
			lane.style.removeProperty('transform-style')
			motion.currentTime = at
			motion.play()
			await expect(inDepth).toBeLessThan(flat * 0.9)

			// The rows in view were triggered: they settle, fully shown, in place.
			// The row is brought to the top first: the motion starts once a row
			// is well inside the list, and where the row sits depends on the row
			// height (taller under the line height Japanese takes), which can
			// leave it cut off at the bottom edge.
			// Wait for the motion itself to end, not a fixed time: on a loaded
			// runner the row is triggered, and its frames advance, late.
			full.scrollIntoView({ block: 'start', behavior: 'instant' })
			// The row's motion starts a paint later; its own `finished` follows.
			await nextPaint()
			await Promise.all(
				full
					.getAnimations({ subtree: true })
					.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
					.map((a) => a.finished),
			)
			for (const card of full.querySelectorAll<HTMLElement>('concert-card')) {
				await expect(getComputedStyle(card).opacity).toBe('1')
				await expect(
					['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(
						getComputedStyle(card).transform,
					),
				).toBe(true)
			}
		}

		await ready(canvasElement)
		const first = rowsInView()
		await check(first.full, first.empty)

		// Grow the window by scrolling, then check rows added on the way.
		for (let i = 1; i <= 6; i++) {
			await scrollEnded(scroll, () =>
				scroll.scrollTo({ top: i * scroll.clientHeight, behavior: 'instant' }),
			)
			await growsInReach(scroll, DEAL_GROUPS, 'bottom')
		}
		await expect(
			scroll.querySelectorAll('.date-group[data-date-key]').length,
		).toBeGreaterThan(12)
		const grown = rowsInView()
		await check(grown.full, grown.empty)
	},
} satisfies Story

/**
 * The deal-in as it runs when rows come into view in one go, in a browser that
 * can start an animation when an element comes into view (Chromium; Safari
 * keeps this check in the end-to-end suite, where it has its own engine
 * project). Under reduced motion there is nothing to run, so this story does
 * not carry the `reduced-motion` tag.
 */
export const DealInWhenRowsArrive = {
	render: () => highwayStory(DEAL_GROUPS),
	play: async ({ canvasElement }) => {
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await ready(canvasElement)

		const scrollBy = (dy: number) =>
			scrollEnded(scroll, () =>
				scroll.scrollBy({ top: dy, behavior: 'instant' }),
			)

		/**
		 * The deal-in animations of the first row wholly inside the scroll area,
		 * one entry per concert card, and that row's date.
		 */
		const rowInView = () => {
			const box = scroll.getBoundingClientRect()
			const row = [
				...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
			].find((g) => {
				const r = g.getBoundingClientRect()
				return r.top >= box.top && r.bottom <= box.bottom
			})
			if (!row) return null
			const all = row
				.getAnimations({ subtree: true })
				.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
			const others = all.filter(
				(a) =>
					(a.effect as KeyframeEffect).target?.localName !== 'concert-card' ||
					(a.effect as KeyframeEffect).pseudoElement !== null,
			).length
			const cards = [...row.querySelectorAll<HTMLElement>('.lane')].flatMap(
				(lane, laneAt) =>
					[...lane.querySelectorAll<HTMLElement>('concert-card')].map(
						(card, index) => {
							const mine = all.filter(
								(a) => (a.effect as KeyframeEffect).target === card,
							)
							const a = mine[0]
							return {
								lane: laneAt,
								index,
								count: mine.length,
								delay: Math.round(Number(a?.effect?.getTiming().delay ?? 0)),
								duration: Number(a?.effect?.getComputedTiming().duration ?? 0),
								currentTime: Number(a?.currentTime ?? 0),
								playState: a?.playState ?? 'none',
								others,
							}
						},
					),
			)
			return { key: row.dataset.dateKey ?? '', cards }
		}

		/**
		 * A row that has just been dealt in: only its concert cards move, each
		 * running, early in its run, 100 ms after the card above it in its lane
		 * and 100 ms per lane (HOME, NEAR, AWAY).
		 */
		const expectDealing = async (
			cards: NonNullable<ReturnType<typeof rowInView>>['cards'],
			stage: string,
		) => {
			await expect(cards.length).toBeGreaterThan(0)
			// Judged in one pass over what was read at the same moment, so the
			// run's progress cannot move between two checks.
			const wrong = cards.filter(
				(card) =>
					card.others !== 0 ||
					card.count !== 1 ||
					card.delay !== (card.lane + card.index) * 100 ||
					card.duration !== 800 ||
					// Started: the row's trigger fired.
					card.playState === 'paused',
			)
			await expect(wrong, stage).toEqual([])
		}

		/**
		 * Waits for the row `pick` returns to have started (the browser starts
		 * it a frame or more after the scroll, later on a busy machine), then
		 * reads it at once.
		 */
		const started = async (
			pick: () => ReturnType<typeof rowInView>,
			stage: string,
		): Promise<NonNullable<ReturnType<typeof rowInView>>> => {
			let row: ReturnType<typeof rowInView> = null
			await waitFor(() => {
				row = pick()
				if (!row || row.cards[0].playState === 'paused')
					throw new Error(
						`${stage}: the row has not started (${JSON.stringify(row?.cards[0])})`,
					)
			})
			return row as unknown as NonNullable<ReturnType<typeof rowInView>>
		}

		// Where the system under test cannot start an animation when an element
		// comes into view there is nothing to check here.
		if (!CSS.supports('timeline-trigger: --t view()')) return

		// @spec components/infrastructure/fan/web/global/timetable-grid "Fast scroll"
		// 1500 px in one frame: rows cross into view far faster than 100 ms.
		await scrollBy(1500)
		const first = await started(rowInView, 'fast scroll')
		await expectDealing(first.cards, 'fast scroll')
		// With no further scrolling, it runs on to its end: its pace is time,
		// not scroll, so the 800 ms are not cut short.
		const dealIns = (key: string) =>
			(scroll
				.querySelector<HTMLElement>(`[data-date-key="${key}"]`)
				?.getAnimations({ subtree: true })
				.filter((a) => (a as CSSAnimation).animationName === 'deal-in') ??
				[]) as CSSAnimation[]
		const ran = dealIns(first.key)
		await expect(ran.length).toBe(first.cards.length)
		await Promise.all(ran.map((a) => a.finished))
		await expect(
			ran.every((a) => {
				const t = a.effect?.getComputedTiming()
				return a.currentTime === Number(t?.endTime)
			}),
			'ran to its end',
		).toBe(true)

		// @spec components/infrastructure/fan/web/global/timetable-grid "A row comes back"
		// Fully out of view, the row is reset; back at the same place it is
		// dealt in again.
		const place = scroll.scrollTop
		await scrollBy(2000)
		// The browser resets the row a frame or more after it leaves the view
		// (later on a busy machine), so wait for it rather than count frames.
		await waitFor(() => {
			const live = dealIns(first.key).filter((a) => a.playState !== 'paused')
			if (live.length > 0)
				throw new Error(
					`reset out of view: ${live.map((a) => `${a.playState}@${a.currentTime}`)}`,
				)
		})
		await scrollBy(place - scroll.scrollTop)
		const again = await started(rowInView, 'row comes back')
		await expect(again.key).toBe(first.key)
		await expectDealing(again.cards, 'row comes back')

		// @spec components/infrastructure/fan/web/global/timetable-grid "Scrolling up after a month jump"
		const next = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="next"]',
		)
		const prev = canvasElement.querySelector<HTMLElement>(
			'.month-jump-button[data-direction="prev"]',
		)
		if (!next || !prev) throw new Error('month jump buttons not rendered')
		// The jump has landed once the list has come to rest on a later month.
		// The jump scrolls twice (an instant step, then the smooth one) and each
		// can send its own `scrollend`, so a rest right after the click may be the
		// first step's. The component holds `jumping` from the click until its
		// own scroll has ended (or its quiet period has passed), which is false
		// only once the jump is over; where the list lands is not what this story
		// checks, only that the jump has finished and the list has stopped.
		const host = canvasElement.querySelector<HTMLElement>('timetable-grid')
		if (!host) throw new Error('timetable-grid not rendered')
		const grid = CustomElement.for<TimetableGrid>(host)
			.viewModel as unknown as { jumping: boolean }
		const rest = watchScrollRest(scroll)
		next.click()
		await waitFor(
			() => {
				expect(grid.jumping, 'the jump is over').toBe(false)
				expect(prev.checkVisibility(), 'the previous-month button shows').toBe(
					true,
				)
				expect(rest.atRest, 'the list is at rest').toBe(true)
			},
			{ timeout: 10_000 },
		)
		rest.stop()
		// Let every deal-in finish first, so that one running afterwards was
		// started by what follows. Then upward, by more than the list is tall:
		// rows come in at the top edge, built by the upward growth.
		await waitFor(() => {
			const running = scroll
				.getAnimations({ subtree: true })
				.filter(
					(a) =>
						(a as CSSAnimation).animationName === 'deal-in' &&
						a.playState === 'running',
				)
			if (running.length > 0) throw new Error('still dealing in')
		})
		const before = rowInView()
		await scrollBy(-2 * scroll.clientHeight)
		await growsInReach(scroll, DEAL_GROUPS, 'top')
		const row = await started(rowInView, 'scrolling up after a jump')
		if (!before) throw new Error('no row in view')
		await expect(
			row.key < before.key,
			`scrolling up reaches an earlier row: ${row.key} after ${before.key}`,
		).toBe(true)
		await expectDealing(row.cards, 'scrolling up after a jump')
	},
} satisfies Story

/**
 * The month-jump capsule gives way to the FAB: with the launcher's arc open
 * both buttons are hidden, and they return when it closes. The launcher is the
 * real one with a fake service; it sits beside the timetable as in the app.
 */
export const MonthJumpHiddenWhileFabOpen = {
	render: () =>
		defineAureliaStory({
			template: `
				<div style="block-size: 560px; display: grid;">
					<timetable-grid date-groups.bind="dateGroups" initial-anchor.bind="anchor" show-beams.bind="false"></timetable-grid>
				</div>
				<action-menu></action-menu>
			`,
			props: {
				dateGroups: THREE_MONTHS,
				anchor: { dateKey: '2026-12-07', offset: 0 },
			},
			register: [
				TimetableGrid,
				ConcertCard,
				BeamVarsCustomAttribute,
				ActionMenu,
			],
			items: [
				noGuide,
				Registration.instance(IActionMenuService, {
					actions: [
						{
							id: 'help',
							labelKey: 'actionMenu.help',
							icon: 'help-circle',
							kind: 'command',
							invoke: () => {},
						},
					],
					handed: 'right',
				}),
				Registration.instance(IRouterEvents, {
					subscribe: () => ({ dispose: () => {} }),
				}),
			],
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Hidden while the action menu is open"
		await ready(canvasElement)
		await waitFor(() =>
			expect(shownJumps(canvasElement)).toEqual(['prev', 'next']),
		)
		const fab = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLButtonElement>(
				'action-menu .action-menu-toggle',
			)
			if (!el) throw new Error('launcher not rendered yet')
			return el
		})
		const capsule = canvasElement.querySelector(
			'.month-jump-capsule',
		) as HTMLElement
		// The FAB opens and closes its panel through popovertarget, inside the
		// click itself, so the capsule's fade is read in the same task as the
		// click: getAnimations() brings the style up to date and the 200 ms fade
		// has just started however loaded the runner is. (Read a frame later, a
		// slow runner had already finished it.)
		const fadeOnClick = () => {
			fab.click()
			return capsule
				.getAnimations()
				.filter(
					(a) =>
						a instanceof CSSTransition &&
						a.transitionProperty === 'opacity' &&
						a.effect?.target === capsule,
				)
		}
		const fading = async (fade: Animation[]) => {
			// @spec components/infrastructure/fan/web/route/timetable "The capsule gives way to the FAB with a fade"
			await expect(fade).toHaveLength(1)
			await expect(Number(fade[0].effect?.getComputedTiming().duration)).toBe(
				200,
			)
		}
		// At rest first (a fade cut short runs for a shorter time).
		await transitionsEnded(capsule)
		await fading(fadeOnClick())
		// The launcher reflects the panel from its toggle event, a task later.
		await waitFor(() => expect(fab.getAttribute('aria-expanded')).toBe('true'))
		await waitFor(() => expect(shownJumps(canvasElement)).toEqual([]))
		await expect(getComputedStyle(capsule).display).toBe('none')

		await transitionsEnded(capsule)
		await fading(fadeOnClick())
		// The launcher reflects the panel from its toggle event, a task later.
		await waitFor(() => expect(fab.getAttribute('aria-expanded')).toBe('false'))
		await waitFor(() =>
			expect(shownJumps(canvasElement)).toEqual(['prev', 'next']),
		)
	},
} satisfies Story

/** The date keys of the groups built now, in order. */
function builtKeys(root: ParentNode): string[] {
	return [...root.querySelectorAll<HTMLElement>('.date-group[data-date-key]')]
		.map((g) => g.dataset.dateKey ?? '')
		.filter(Boolean)
}

/**
 * A long list (the reference account's 225 dates) is built as a window of at
 * most 24 dates, the same number as for a shorter one: the number built does
 * not depend on how many dates are loaded.
 */
export const WindowIsIndependentOfListLength = {
	render: () => highwayStory(LONG_GROUPS),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Only the window is built"
		await ready(canvasElement)
		const long = builtKeys(canvasElement).length
		await expect(long).toBeGreaterThan(0)
		await expect(long).toBeLessThanOrEqual(24)
		// The number built is the same for a shorter list of the same dates.
		const host = canvasElement.querySelector<HTMLElement>('timetable-grid')
		if (!host) throw new Error('timetable-grid not rendered')
		const vm = CustomElement.for<TimetableGrid>(host).viewModel
		vm.dateGroups = LONG_GROUPS.slice(0, 40)
		// The new, shorter list is built a paint later.
		await nextPaint()
		await expect(builtKeys(canvasElement).length).toBe(long)
	},
} satisfies Story

/**
 * Scrolling a long list down: only a window of the dates is built at first
 * (at most 24), the window grows before the bottom is reached, and it reaches
 * the last date; every group built on the way keeps its lanes aligned with the
 * stage header, adds no layout shift, and its date separator is sticky within
 * its own group.
 */
export const WindowGrowsWhileScrolling = {
	render: () => highwayStory(LONG_GROUPS.slice(0, 40)),
	play: async ({ canvasElement }) => {
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await ready(canvasElement)

		// Layout shifts of the timetable, the way CLS counts them.
		let shift = 0
		const observer = new PerformanceObserver((list) => {
			for (const e of list.getEntries() as (PerformanceEntry & {
				value: number
				hadRecentInput: boolean
				sources?: { node?: Node | null }[]
			})[]) {
				const inTimetable = (e.sources ?? []).some(
					(src) =>
						(src.node instanceof Element
							? src.node
							: src.node?.parentElement
						)?.closest('timetable-grid') &&
						!(
							src.node instanceof Element ? src.node : src.node?.parentElement
						)?.closest('.month-jump'),
				)
				if (!e.hadRecentInput && inTimetable) shift += e.value
			}
		})
		observer.observe({ type: 'layout-shift', buffered: true })

		const first = builtKeys(canvasElement)
		await expect(first.length).toBeGreaterThan(0)
		await expect(first.length).toBeLessThanOrEqual(24)

		// @spec components/infrastructure/fan/web/route/timetable "Scrolling down reaches every later date"
		// Later dates arrive before the end of the built content is reached:
		// stop half a screen short of it and the window has already grown.
		const shiftBefore = shift
		await scrollEnded(scroll, () =>
			scroll.scrollTo({
				top: scroll.scrollHeight - scroll.clientHeight * 1.4,
				behavior: 'instant',
			}),
		)
		await waitFor(() =>
			expect(builtKeys(canvasElement).length).toBeGreaterThan(first.length),
		)
		const last = LONG_GROUPS[39].dateKey
		for (let i = 0; i < 400 && !builtKeys(canvasElement).includes(last); i++) {
			await scrollEnded(scroll, () =>
				scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' }),
			)
			await growsInReach(scroll, LONG_GROUPS.slice(0, 40), 'bottom')
		}
		await expect(builtKeys(canvasElement)).toContain(last)

		// @spec components/infrastructure/fan/web/route/timetable "Viewport-scoping off-screen content does not regress sticky headers or shift layout"
		await nextPaint()
		await expect(shift - shiftBefore).toBe(0)
		observer.disconnect()
		const separators = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'timetable-grid .date-separator',
			),
		].map((el) => ({
			position: getComputedStyle(el).position,
			inGroup: el.parentElement?.classList.contains('date-group') ?? false,
		}))
		await expect(separators.length).toBeGreaterThan(first.length)
		await expect(
			separators.filter((sep) => sep.position !== 'sticky' || !sep.inGroup),
		).toEqual([])

		// @spec components/infrastructure/fan/web/route/timetable "Lanes stay aligned in every built group"
		// Three lanes, including the groups added while scrolling.
		await assertLanesAlignWithStageHeader(canvasElement, 3, true)
	},
} satisfies Story

/**
 * The two-lane list of Discovery's Concerts view builds the same window and
 * keeps every group aligned the same way after scrolling; HOME and NEARBY
 * concerts are in their lanes and nothing is drawn for AWAY.
 */
export const TwoLanesWhileScrolling = {
	render: () => highwayStory(DEAL_GROUPS, true),
	play: async ({ canvasElement }) => {
		// The presentational half of discovery "HOME and NEARBY lanes rendered";
		// the mapping of ListByLocation groups to lanes is checked in
		// test/components/discovery-concerts.spec.ts, which carries the scenario.
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await ready(canvasElement)
		await expect(builtKeys(canvasElement).length).toBeLessThanOrEqual(24)
		for (let i = 0; i < 12; i++) {
			await scrollEnded(scroll, () =>
				scroll.scrollBy({ top: scroll.clientHeight, behavior: 'instant' }),
			)
			await growsInReach(scroll, DEAL_GROUPS, 'bottom')
		}
		await assertLanesAlignWithStageHeader(canvasElement, 2, true)
		await expect(canvasElement.querySelector('[data-lane="away"]')).toBeNull()
		for (const lane of ['home', 'near']) {
			await expect(
				canvasElement.querySelector(
					`.date-group li.lane[data-lane="${lane}"] [data-live-card]`,
				),
			).not.toBeNull()
		}
	},
} satisfies Story

/**
 * The timetable opened deep in the list, as on re-entry, and scrolled up a
 * little at a time: earlier dates are added above more than once, and on every
 * step the date at the top edge moves by exactly what was scrolled.
 */
export const ScrollingUpFromRestoredDate = {
	render: () =>
		defineAureliaStory({
			template: `
				<div style="block-size: 560px; display: grid;">
					<timetable-grid date-groups.bind="dateGroups" initial-anchor.bind="anchor" show-beams.bind="false"></timetable-grid>
				</div>
			`,
			props: {
				dateGroups: DEAL_GROUPS,
				// The nearest start that still adds earlier dates more than once on the way
				// up (14 adds them once and fails the check below). A deeper start only
				// adds steps, each ending on its own `scrollend`.
				anchor: { dateKey: DEAL_GROUPS[15].dateKey, offset: 0 },
			},
			register: [TimetableGrid, ConcertCard, BeamVarsCustomAttribute],
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/timetable "Scrolling up from a restored date reaches earlier dates without a jump"
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		const groups = () => [
			...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
		]
		await waitFor(() => expect(scroll.scrollTop).toBeGreaterThan(0), {
			timeout: 10_000,
		})
		await growsInReach(scroll, DEAL_GROUPS, 'top')
		const out: { grew: boolean; drift: number }[] = []
		for (let i = 0; i < 400 && scroll.scrollTop > 0; i++) {
			const edge = scroll.getBoundingClientRect().top
			const top = groups().find((g) => g.getBoundingClientRect().bottom > edge)
			if (!top) break
			const key = top.dataset.dateKey
			const before = top.getBoundingClientRect().top
			const firstBefore = groups()[0].dataset.dateKey
			let scrolled = 0
			await scrollEnded(scroll, () => {
				// An instant scroll has moved by the time `scrollBy` returns; the
				// window may grow, and put the list back in place, before `scrollend`.
				const scrollBefore = scroll.scrollTop
				scroll.scrollBy({ top: -240, behavior: 'instant' })
				scrolled = scrollBefore - scroll.scrollTop
			})
			await growsInReach(scroll, DEAL_GROUPS, 'top')
			const same = groups().find((g) => g.dataset.dateKey === key)
			out.push({
				grew: groups()[0].dataset.dateKey !== firstBefore,
				drift: Math.round(
					(same?.getBoundingClientRect().top ?? Number.NaN) - before - scrolled,
				),
			})
		}
		// Earlier dates were added on the way up, more than once.
		await expect(out.filter((st) => st.grew).length).toBeGreaterThan(1)
		await expect(out.filter((st) => !(Math.abs(st.drift) < 2))).toEqual([])
		// And it got all the way up: the first loaded date is built.
		await expect(builtKeys(canvasElement)).toContain(DEAL_GROUPS[0].dateKey)
	},
} satisfies Story

/**
 * Where a row's deal-in starts: once 40% of the row is in view, not before. A
 * row below the list's bottom edge is scrolled in until a little under 40% of
 * its height shows (its first card waits), then a little over (it starts).
 * In a browser that can start an animation when an element comes into view.
 */
export const DealInStartsAtFortyPercent = {
	render: () => highwayStory(DEAL_GROUPS),
	play: async ({ canvasElement }) => {
		if (!CSS.supports('timeline-trigger: --t view()')) return
		const scroll = canvasElement.querySelector<HTMLElement>('.concert-scroll')
		if (!scroll) throw new Error('concert-scroll not rendered')
		await ready(canvasElement)

		const box = scroll.getBoundingClientRect()
		const row = [
			...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
		].find((g) => g.getBoundingClientRect().top >= box.bottom)
		if (!row) throw new Error('no row below the list')
		const height = row.getBoundingClientRect().height
		const card = row.querySelector<HTMLElement>('concert-card')
		if (!card) throw new Error('no card in the row')
		const motion = () =>
			card
				.getAnimations()
				.find((a) => (a as CSSAnimation).animationName === 'deal-in')

		/** Scrolls until `visible` px of the row show above the bottom edge. */
		const showPx = (visible: number) =>
			scrollEnded(scroll, () =>
				scroll.scrollBy({
					top: row.getBoundingClientRect().top - (box.bottom - visible),
					behavior: 'instant',
				}),
			)

		// @spec components/infrastructure/fan/web/global/timetable-grid "The deal-in starts at 40% of the row"
		await showPx(height * 0.4 - 16)
		// A bounded absence check, in paints because a trigger is evaluated once
		// a frame and nothing reports one that did not fire.
		for (let i = 0; i < 5; i++) await nextPaint()
		await expect(motion()?.playState).toBe('paused')
		await showPx(height * 0.4 + 16)
		await waitFor(() => expect(motion()?.playState).not.toBe('paused'))
	},
} satisfies Story
