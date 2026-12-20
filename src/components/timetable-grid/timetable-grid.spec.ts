import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn(() => fakeElement),
		bindable: actual.bindable,
		observable: actual.observable,
	}
})

import type { Concert, DateGroup } from '../../entities/concert'
import { JUMP_SETTLE_MS, TimetableGrid } from './timetable-grid'

const fakeElement = {
	querySelector: vi.fn((): unknown => null),
	querySelectorAll: vi.fn((_selector: string): unknown[] => []),
	style: { setProperty: vi.fn() },
}

function makeConcert(overrides: Partial<Concert>): Concert {
	return {
		id: 'e1',
		artistName: 'Artist',
		artistId: 'a1',
		performers: [{ id: '', name: 'Artist' }],
		venueName: 'Venue',
		locationLabel: 'Tokyo',
		date: new Date('2026-04-01'),
		startTime: '18:00',
		title: 'Live',
		sourceUrl: '',
		isFirstParty: false,
		hypeLevel: 'home',
		matched: true,
		artistHue: 0,
		...overrides,
	}
}

/** The quiet period the code under test uses, and the two frames after it. */
const QUIET_MS = JUMP_SETTLE_MS + 50

describe('TimetableGrid', () => {
	let sut: TimetableGrid

	beforeEach(() => {
		vi.clearAllMocks()
		fakeElement.querySelector.mockReturnValue(null)
		fakeElement.querySelectorAll.mockReturnValue([])
		sut = new TimetableGrid()
	})

	afterEach(() => {
		// Releases a month jump's pending frame and timer, so none fires after
		// the test environment is torn down.
		sut.detaching()
		vi.restoreAllMocks()
	})

	describe('dateGroups bindable', () => {
		it('defaults to empty array', () => {
			expect(sut.dateGroups).toEqual([])
		})

		it('accepts date groups', () => {
			const groups: DateGroup[] = [
				{
					label: '2026-04-01',
					dateKey: '2026-04-01',
					isFirstOfMonth: false,
					monthSeparatorLabel: '',
					home: [],
					nearby: [],
					away: [],
				},
			]
			sut.dateGroups = groups

			expect(sut.dateGroups).toHaveLength(1)
		})
	})

	describe('isReadonly bindable', () => {
		it('defaults to false', () => {
			expect(sut.isReadonly).toBe(false)
		})
	})

	describe('scrollAnchor', () => {
		function group(dateKey: string, top: number, bottom: number) {
			return {
				dataset: { dateKey },
				getBoundingClientRect: () => ({ top, bottom }),
				scrollIntoView: vi.fn(),
			}
		}

		function withScroller(
			scroller: { scrollTop: number } | null,
			top = 100,
			groups: ReturnType<typeof group>[] = [],
		) {
			const el = scroller && {
				...scroller,
				getBoundingClientRect: () => ({ top }),
				querySelectorAll: () => groups,
				scrollBy(this: { scrollTop: number }, { top }: { top: number }) {
					this.scrollTop += top
				},
			}
			fakeElement.querySelector.mockImplementation(((sel: string) =>
				sel === '.concert-scroll' ? el : null) as never)
			return el
		}

		it('names the group at the top edge and how far into it', () => {
			withScroller({ scrollTop: 0 }, 100, [
				// Scrolled past: its bottom is above the edge.
				group('2026-07-15', -300, 40),
				// The one the fan is looking at, 60px in.
				group('2026-07-18', 40, 500),
				group('2026-07-20', 500, 900),
			])

			expect(sut.scrollAnchor).toEqual({ dateKey: '2026-07-18', offset: 60 })
		})

		it('counts back from the first group while the prompt card above it shows', () => {
			withScroller({ scrollTop: 0 }, 100, [group('2026-07-15', 245, 600)])

			expect(sut.scrollAnchor).toEqual({ dateKey: '2026-07-15', offset: -145 })
		})

		it('restores by scrolling the named group into view, not by arithmetic', () => {
			// The browser resolves where the group is; only then is the fan's offset
			// into it applied.
			const target = group('2026-07-18', 4000, 4400)
			const scroller = withScroller({ scrollTop: 0 }, 100, [target])

			sut.scrollAnchor = { dateKey: '2026-07-18', offset: 60 }

			// Instant: the list scrolls smoothly by its stylesheet, but a restore
			// must not animate, or the offset would add to a part-way position.
			expect(target.scrollIntoView).toHaveBeenCalledWith({
				block: 'start',
				inline: 'nearest',
				behavior: 'instant',
			})
			expect(scroller?.scrollTop).toBe(60)
		})

		// @spec components/infrastructure/fan/web/route/timetable "The anchored date is gone"
		it('lands on the nearest later date when the anchored date is gone', () => {
			// A background refresh can drop a date that has since passed. The fan
			// lands on the next date that remains, not at the top — and without the
			// offset, which was measured into the date that is gone.
			const earlier = group('2026-07-15', -300, 40)
			const later = group('2026-07-20', 40, 500)
			const scroller = withScroller({ scrollTop: 250 }, 100, [earlier, later])

			sut.scrollAnchor = { dateKey: '2026-07-18', offset: 60 }

			expect(earlier.scrollIntoView).not.toHaveBeenCalled()
			expect(later.scrollIntoView).toHaveBeenCalledWith({
				block: 'start',
				inline: 'nearest',
				behavior: 'instant',
			})
			expect(scroller?.scrollTop).toBe(250)
		})

		it('stays put when no date at or after the anchor remains', () => {
			const only = group('2026-07-15', 40, 500)
			const scroller = withScroller({ scrollTop: 250 }, 100, [only])

			sut.scrollAnchor = { dateKey: '2026-07-18', offset: 60 }

			expect(only.scrollIntoView).not.toHaveBeenCalled()
			expect(scroller?.scrollTop).toBe(250)
		})

		it('is inert before the view is in the DOM', () => {
			withScroller(null)

			expect(sut.scrollAnchor).toBeNull()
			expect(() => {
				sut.scrollAnchor = { dateKey: '2026-07-18', offset: 60 }
			}).not.toThrow()
		})
	})

	describe('month jump', () => {
		const TIMETABLE = 'components/infrastructure/fan/web/route/timetable'

		/** One date group per day of each given month ("2026-11": 30 days). */
		function months(...spec: [string, number][]): DateGroup[] {
			return spec.flatMap(([month, days]) =>
				Array.from({ length: days }, (_, i) => {
					const dateKey = `${month}-${String(i + 1).padStart(2, '0')}`
					return {
						label: dateKey,
						dateKey,
						isFirstOfMonth: i === 0,
						monthSeparatorLabel: '',
						home: [],
						nearby: [],
						away: [],
					}
				}),
			)
		}

		/**
		 * A scroll container whose built groups are `visibleGroups`, 100px each,
		 * with `top` naming the date at the top edge. Scrolls are recorded in
		 * order: `scrollTo 0 instant`, `into <date> instant`, or
		 * `into <date> css` for a scroll whose motion the stylesheet decides.
		 */
		/** The `scroll` listeners on the fake scroll container. */
		let scrollListeners: Array<() => void> = []
		const scrollEvent = () => {
			for (const listener of [...scrollListeners]) listener()
		}

		function mount(sut: TimetableGrid, top: { key: string }) {
			const scrolls: string[] = []
			scrollListeners = []
			// A node reads where the top edge is when asked, as a real box does.
			const node = (dateKey: string, i: number, at: number) => ({
				dataset: { dateKey },
				getBoundingClientRect: () => {
					const keys = sut.visibleGroups.map((g) => g.dateKey)
					const now = keys.includes(top.key) ? keys.indexOf(top.key) : at
					return {
						top: (i - now) * 100,
						bottom: (i - now) * 100 + 100,
					}
				},
				scrollIntoView: (o: ScrollIntoViewOptions) => {
					scrolls.push(`into ${dateKey} ${o.behavior ?? 'css'}`)
				},
			})
			const el = {
				scrollTop: 0,
				getBoundingClientRect: () => ({ top: 0 }),
				querySelectorAll: () => {
					const keys = sut.visibleGroups.map((g) => g.dateKey)
					const at = Math.max(0, keys.indexOf(top.key))
					return keys.map((k, i) => node(k, i, at))
				},
				scrollTo: (o: ScrollToOptions) => {
					scrolls.push(`scrollTo ${o.top} ${o.behavior}`)
				},
				scrollBy: () => {},
				addEventListener: (type: string, listener: () => void) => {
					if (type === 'scroll') scrollListeners.push(listener)
				},
				removeEventListener: (type: string, listener: () => void) => {
					if (type === 'scroll')
						scrollListeners = scrollListeners.filter((l) => l !== listener)
				},
			}
			fakeElement.querySelector.mockImplementation(((sel: string) =>
				sel === '.concert-scroll' ? el : null) as never)
			return scrolls
		}

		/** Show the window around `key` with `key` at the top edge. */
		function openAt(sut: TimetableGrid, groups: DateGroup[], key: string) {
			sut.dateGroups = groups
			sut.initialAnchor = { dateKey: key, offset: 0 }
			sut.binding()
			const top = { key }
			const scrolls = mount(sut, top)
			sut.attached()
			scrolls.length = 0
			return { top, scrolls }
		}

		const built = (sut: TimetableGrid) =>
			sut.visibleGroups.map((g) => g.dateKey)

		// @spec components/infrastructure/fan/web/route/timetable "Next month from the middle of November"
		it('moves to the first December date, scrolling down to it, with no history entry', () => {
			const push = vi.spyOn(window.history, 'pushState')
			const replace = vi.spyOn(window.history, 'replaceState')
			const { scrolls } = openAt(
				sut,
				months(['2026-11', 30], ['2026-12', 31]),
				'2026-11-14',
			)

			sut.jumpToMonth(1)

			// The window opens two dates above December's first date, the view
			// is put at its top at once, and the stylesheet animates the short
			// scroll down to the target.
			expect(built(sut)[0]).toBe('2026-11-29')
			expect(built(sut)).toContain('2026-12-01')
			expect(scrolls).toEqual(['scrollTo 0 instant', 'into 2026-12-01 css'])
			expect(push).not.toHaveBeenCalled()
			expect(replace).not.toHaveBeenCalled()
		})

		it('counts a scroll or a jump as the fan having moved the list', () => {
			openAt(sut, months(['2026-11', 30], ['2026-12', 31]), '2026-11-01')
			expect(sut.moved).toBe(false)
			sut.jumpToMonth(1)
			expect(sut.moved).toBe(true)

			sut.moved = false
			sut.onScrollEnd()
			expect(sut.moved).toBe(true)
		})

		it('gives the cards of the new window their beams', () => {
			const groups = months(['2026-11', 30], ['2026-12', 31]).map((g) => ({
				...g,
				home: [makeConcert({ id: `c-${g.dateKey}`, matched: true })],
			}))
			openAt(sut, groups, '2026-11-01')
			expect(sut.laserBeams.map((b) => b.timeline)).not.toContain(
				'--beam-c-2026-12-01',
			)

			sut.jumpToMonth(1)

			const beams = sut.laserBeams.map((b) => b.timeline)
			expect(beams).toEqual(
				sut.visibleGroups.map((g) => `--beam-c-${g.dateKey}`),
			)
			expect(beams).toContain('--beam-c-2026-12-01')
		})

		// @spec components/infrastructure/fan/web/route/timetable "Previous month"
		it('moves to the first November date, scrolling up to it', () => {
			const { scrolls } = openAt(
				sut,
				months(['2026-11', 30], ['2026-12', 31]),
				'2026-12-05',
			)

			sut.jumpToMonth(-1)

			// Put two dates below the target first, so the final scroll runs up.
			expect(built(sut)[0]).toBe('2026-11-01')
			expect(scrolls).toEqual([
				'into 2026-11-03 instant',
				'into 2026-11-01 css',
			])
		})

		it('skips a month with no loaded dates', () => {
			const { scrolls } = openAt(
				sut,
				months(['2026-10', 3], ['2026-12', 3]),
				'2026-10-02',
			)
			expect(sut.nextMonth).toEqual(new Date(2026, 11))

			sut.jumpToMonth(1)

			expect(scrolls.at(-1)).toBe('into 2026-12-01 css')
		})

		// @spec components/infrastructure/fan/web/route/timetable "A month jump builds only around the target month"
		it('builds only a window around the target, however far it is', () => {
			// A long November the fan has scrolled into: the window grew to 36
			// dates before the jump.
			const groups = months(['2026-11', 30], ['2026-12', 31], ['2027-01', 31])
			const { top } = openAt(sut, groups, '2026-11-01')
			for (let i = 0; i < 2; i++) {
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.bottomEdge }])
			}
			sut.bottomEdge = {} as HTMLElement
			// @ts-expect-error -- the edge observer's callback
			sut.onEdgesSeen([{ isIntersecting: true, target: sut.bottomEdge }])
			expect(built(sut).length).toBeGreaterThan(24)
			top.key = '2026-11-02'

			sut.jumpToMonth(1)

			expect(built(sut).length).toBeLessThanOrEqual(24)
			expect(built(sut)).toContain('2026-12-01')
			// The November dates scrolled past are not built until the fan
			// scrolls up to them.
			expect(built(sut)).not.toContain('2026-11-02')
		})

		it('adds no dates while the jump scrolls, and resumes when it ends', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				top.key = '2026-12-01'
				const after = built(sut)

				// The top edge is within reach right after the jump.
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut)).toEqual(after)

				// A browser that fires no `scrollend` is released by the timeout.
				vi.advanceTimersByTime(QUIET_MS)
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut).length).toBeGreaterThan(after.length)
				expect(built(sut)[0] < after[0]).toBe(true)
			} finally {
				vi.useRealTimers()
			}
		})

		it('stays paused while the jump keeps scrolling, and resumes after a quiet period', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				top.key = '2026-12-01'
				const after = built(sut)

				// A smooth scroll that outlasts the quiet period: a scroll event
				// arrives just inside the quiet period, ten times over.
				for (let i = 0; i < 10; i++) {
					vi.advanceTimersByTime(QUIET_MS - 200)
					scrollEvent()
				}
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut)).toEqual(after)

				vi.advanceTimersByTime(QUIET_MS)
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut).length).toBeGreaterThan(after.length)
			} finally {
				vi.useRealTimers()
			}
		})

		it('stays paused when a stalled page runs the timer before the scroll reports', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				top.key = '2026-12-01'
				const after = built(sut)

				// The timer has expired; the scroll event comes with the next frame.
				vi.advanceTimersByTime(JUMP_SETTLE_MS)
				scrollEvent()
				vi.advanceTimersByTime(100)
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])

				expect(built(sut)).toEqual(after)
			} finally {
				vi.useRealTimers()
			}
		})

		it('is released after a quiet period when the list cannot scroll at all', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				top.key = '2026-12-01'
				const after = built(sut)

				// No `scroll` and no `scrollend` ever comes.
				vi.advanceTimersByTime(QUIET_MS)
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut).length).toBeGreaterThan(after.length)
			} finally {
				vi.useRealTimers()
			}
		})

		it('leaves no frame or timer pending once detached', () => {
			vi.useFakeTimers()
			try {
				openAt(sut, months(['2026-11', 30], ['2026-12', 31]), '2026-11-14')
				sut.jumpToMonth(1)
				expect(vi.getTimerCount()).toBe(2)

				sut.detaching()

				expect(vi.getTimerCount()).toBe(0)
			} finally {
				vi.useRealTimers()
			}
		})

		it('resumes growth on the scroll end of the jump, not of its placement', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				top.key = '2026-12-01'
				const after = built(sut)

				// A `scrollend` in the same frame belongs to the instant placement.
				sut.onScrollEnd()
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut)).toEqual(after)

				// One from a later frame ends the jump's smooth scroll.
				vi.advanceTimersByTime(20)
				sut.onScrollEnd()
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut).length).toBeGreaterThan(after.length)
			} finally {
				vi.useRealTimers()
			}
		})

		it('ignores a scroll end that comes before the jump has landed', () => {
			vi.useFakeTimers()
			try {
				sut.topEdge = {} as HTMLElement
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				const after = built(sut)
				vi.advanceTimersByTime(20)

				// An earlier scroll's end, with the list still above the target:
				// letting it end the jump would resume growth and cancel the scroll.
				top.key = '2026-11-29'
				sut.onScrollEnd()
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut)).toEqual(after)

				// The scroll's own end, with the target at the top.
				top.key = '2026-12-01'
				sut.onScrollEnd()
				// @ts-expect-error -- the edge observer's callback
				sut.onEdgesSeen([{ isIntersecting: true, target: sut.topEdge }])
				expect(built(sut).length).toBeGreaterThan(after.length)
			} finally {
				vi.useRealTimers()
			}
		})

		it('ends an upward jump at the top of the list, though the target is not aligned', () => {
			vi.useFakeTimers()
			try {
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-12-05',
				)
				sut.jumpToMonth(-1)
				const jumping = () => (sut as unknown as { jumping: boolean }).jumping
				vi.advanceTimersByTime(20)

				// The fan flicks up past the target: the fake scroll container is at its
				// top (`scrollTop` 0) with the target two dates below the top edge.
				top.key = '2026-11-03'
				expect(jumping()).toBe(true)
				sut.onScrollEnd()
				expect(jumping()).toBe(false)
			} finally {
				vi.useRealTimers()
			}
		})

		it('keeps a downward jump going at the top of the list', () => {
			vi.useFakeTimers()
			try {
				const { top } = openAt(
					sut,
					months(['2026-11', 30], ['2026-12', 31]),
					'2026-11-14',
				)
				sut.jumpToMonth(1)
				vi.advanceTimersByTime(20)

				// A scroll that ends at the top is not the jump's: it runs down.
				top.key = '2026-11-29'
				sut.onScrollEnd()
				expect((sut as unknown as { jumping: boolean }).jumping).toBe(true)
			} finally {
				vi.useRealTimers()
			}
		})

		// @spec components/infrastructure/fan/web/route/timetable "No month in that direction"
		it('offers no next month from the last month with loaded dates', () => {
			const { top } = openAt(
				sut,
				months(['2026-11', 30], ['2026-12', 31]),
				'2026-11-28',
			)
			expect(sut.nextMonth).toEqual(new Date(2026, 11))

			// The fan scrolls into December; the buttons follow when it ends.
			top.key = '2026-12-02'
			sut.onScrollEnd()

			expect(sut.nextMonth).toBeNull()
			expect(sut.prevMonth).toEqual(new Date(2026, 10))
		})

		it('offers the next month and no previous one on first display', () => {
			sut.dateGroups = months(['2026-11', 30], ['2026-12', 31])
			sut.binding()

			// Set before the view is attached, from the date the window opens at;
			// the stylesheet shows each button whose month exists.
			expect(sut.prevMonth).toBeNull()
			expect(sut.nextMonth).toEqual(new Date(2026, 11))
		})

		it(`follows a replaced list (${TIMETABLE})`, () => {
			const { top } = openAt(
				sut,
				months(['2026-11', 30], ['2026-12', 31]),
				'2026-11-14',
			)
			top.key = '2026-11-14'
			sut.dateGroups = months(['2026-11', 30])
			sut.dateGroupsChanged()

			// One month only: the capsule leaves, its buttons as they were.
			expect(sut.noOtherMonth).toBe(true)
		})
	})

	describe('beam timelines', () => {
		function matchedGroups(count: number): DateGroup[] {
			return [
				{
					label: '2026-04-01',
					dateKey: '2026-04-01',
					isFirstOfMonth: false,
					monthSeparatorLabel: '',
					home: Array.from({ length: count }, (_, i) =>
						makeConcert({ id: `e${i}`, matched: true }),
					),
					nearby: [],
					away: [],
				},
			]
		}

		it('assigns one beam per matched concert, named after the concert', () => {
			sut.dateGroups = matchedGroups(3)
			sut.binding()
			sut.attached()

			// Named by concert, not by a running index, so the name a card carries
			// from the moment it is built never has to change.
			expect(sut.laserBeams.map((b) => b.timeline)).toEqual([
				'--beam-e0',
				'--beam-e1',
				'--beam-e2',
			])
		})

		it('puts every beam timeline in scope on the host', () => {
			sut.dateGroups = matchedGroups(2)
			sut.binding()
			sut.attached()

			// The beams sit in a viewport-fixed overlay and are NOT descendants of
			// the cards that drive them, so a named timeline only resolves if a
			// common ancestor scopes it. Written once per beam-set change — the
			// component no longer touches the DOM per frame at all.
			expect(fakeElement.style.setProperty).toHaveBeenCalledWith(
				'timeline-scope',
				'--beam-e0, --beam-e1',
			)
		})

		it('clears the timeline scope when nothing is matched', () => {
			sut.dateGroups = [
				{
					label: '2026-04-01',
					dateKey: '2026-04-01',
					isFirstOfMonth: false,
					monthSeparatorLabel: '',
					home: [makeConcert({ id: 'e0', matched: false })],
					nearby: [],
					away: [],
				},
			]
			sut.binding()
			sut.attached()

			expect(sut.laserBeams).toHaveLength(0)
			expect(fakeElement.style.setProperty).toHaveBeenCalledWith(
				'timeline-scope',
				'none',
			)
		})

		it('reads no card geometry and schedules no frames', () => {
			const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame')

			sut.dateGroups = matchedGroups(4)
			sut.binding()
			sut.attached()

			// The whole point of driving beams from CSS: measuring cards forced
			// layout of content the browser would otherwise skip, so the component
			// must not query or measure the timetable at all. Nor schedule a frame —
			// a view timeline registers on its own once the browser has laid the
			// group out; a component-side nudge was tried and measured to change
			// nothing (18 of 40 live either way).
			expect(fakeElement.querySelectorAll).not.toHaveBeenCalled()
			// The one lookup allowed is the scroll container, the edge observer's
			// root (jsdom now has an observer, as every supported browser does).
			expect(
				(fakeElement.querySelector.mock.calls as unknown[][]).filter(
					([selector]) => selector !== '.concert-scroll',
				),
			).toEqual([])
			expect(rafSpy).not.toHaveBeenCalled()
		})
	})
})
