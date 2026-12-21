import { tasksSettled } from '@aurelia/runtime'
import { DI, INode, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'
import { IAnimationPreference } from '../../../services/animation-preference'
import { IGuideService } from '../../../services/guide-service'
import type { MyArtist } from '../my-artists-route'
import { TierView } from './tier-view'

const SPEC = 'components/infrastructure/fan/web/route/my-artists'

/** A Tier view whose guide moment is showing its line. */
function view(reducedMotion: boolean) {
	const element = document.createElement('div')
	element.innerHTML = `
		<div data-tier-row="away"><p class="tier-band"></p><p class="tier-empty"></p></div>
		<button data-tier-artist="a1"></button>`
	const cancel = vi.fn()
	// The carry never ends in a test: the demonstration waits at it.
	const animate = vi.fn(() => ({ cancel, finished: new Promise(() => {}) }))
	element.getAnimations = () => []
	const card = element.querySelector('button') as HTMLButtonElement
	card.animate = animate as unknown as typeof card.animate
	const container = DI.createContainer()
	container.register(
		Registration.instance(INode, element),
		Registration.instance(IGuideService, {
			current: 'myArtists.tier',
			lineShown: true,
		}),
		Registration.instance(IAnimationPreference, { reducedMotion }),
	)
	const sut = container.invoke(TierView)
	sut.guideId = 'a1'
	const moved = vi.fn()
	element.addEventListener('tier-move', moved)
	const demo = () =>
		(sut as unknown as { demoChanged(shows: boolean): void }).demoChanged(
			sut.showsDemo,
		)
	return { sut, animate, cancel, moved, demo, element }
}

describe("the Tier view's demonstration of a move", () => {
	it('carries the card again and again and moves nothing', async () => {
		const { animate, moved, demo, element } = view(false)

		demo()
		await vi.waitFor(() => expect(animate).toHaveBeenCalledOnce())
		expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.any(Object))
		// The rows are drop targets while the card is carried, and move nothing.
		expect(element.hasAttribute('data-moving')).toBe(true)
		expect(moved).not.toHaveBeenCalled()
	})

	it('is not shown with a reduced-motion preference', async () => {
		const { sut, animate, demo } = view(true)

		demo()
		await tasksSettled()

		expect(sut.showsDemo).toBe(false)
		expect(animate).not.toHaveBeenCalled()
	})

	it('stops when the screen leaves', async () => {
		const { sut, animate, cancel, demo, element } = view(false)
		demo()
		await vi.waitFor(() => expect(animate).toHaveBeenCalledOnce())

		sut.detaching()

		expect(cancel).toHaveBeenCalledOnce()
		expect(element.hasAttribute('data-moving')).toBe(false)
	})
})

describe('the artists the tier list image takes from the Tier view', () => {
	it(`@spec ${SPEC} "Rows follow the Tier view"`, () => {
		const artist = (name: string, hype: string): MyArtist =>
			({ artist: { id: name, name, mbid: '' }, hype }) as unknown as MyArtist
		const { sut } = view(false)
		sut.artists = [
			artist('Yorushika', 'away'),
			artist('sumika', 'home'),
			artist('Vaundy', 'away'),
			artist('King Gnu', 'nearby'),
			artist('Ado', 'watch'),
		]
		sut.excluded = ['Yorushika']

		// The rows' order, with neither the Watch artist nor the one kept off.
		expect(sut.listed.map((a) => a.artist.name)).toEqual([
			'Vaundy',
			'King Gnu',
			'sumika',
		])
		expect(sut.excludedCount).toBe(2)
	})
})

describe('moving an artist in the Tier view', () => {
	const artist = (name: string, hype: string): MyArtist =>
		({
			artist: { id: name, name, mbid: '' },
			hype,
			hue: 10,
		}) as unknown as MyArtist
	const editing = () => {
		const made = view(false)
		made.sut.artists = [artist('Vaundy', 'nearby'), artist('sumika', 'home')]
		made.sut.editing = true
		made.element.scrollTop = 0
		return made
	}

	it(`@spec ${SPEC} "Tapping a card outside edit mode"`, () => {
		const { sut, element } = view(false)
		sut.artists = [artist('Vaundy', 'nearby')]

		sut.clicked(sut.artists[0])

		expect(sut.selected).toBeUndefined()
		expect(element.hasAttribute('data-moving')).toBe(false)
	})

	it(`@spec ${SPEC} "Selecting by tap shows the drop targets"`, () => {
		const { sut, element } = editing()

		sut.clicked(sut.artists[0])

		expect(sut.selected?.artist.name).toBe('Vaundy')
		expect(element.hasAttribute('data-moving')).toBe(true)
		expect(sut.movingRow).toBe('nearby')
		// Each of the four targets is at least 64 px and at most 120 px tall.
		const target = Number.parseFloat(
			element.style.getPropertyValue('--_target-height'),
		)
		expect(target).toBeGreaterThanOrEqual(64)
		expect(target).toBeLessThanOrEqual(120)
	})

	it(`@spec ${SPEC} "Dropping nowhere"`, () => {
		const { sut, element, moved } = editing()
		element.scrollTop = 240
		const card = document.createElement('button')
		document.body.append(card)
		document.elementFromPoint = () => null
		const at = (x: number, y: number) =>
			({
				button: 0,
				pointerId: 1,
				clientX: x,
				clientY: y,
				currentTarget: card,
			}) as unknown as PointerEvent

		// A drag that ends outside every row moves nothing.
		sut.pressed(at(10, 10), sut.artists[0])
		sut.moved(at(40, 40))
		expect(element.hasAttribute('data-moving')).toBe(true)
		sut.released(at(40, 40))

		expect(element.hasAttribute('data-moving')).toBe(false)
		expect(element.scrollTop).toBe(240)
		expect(moved).not.toHaveBeenCalled()
	})

	it('a tap on the selected card, in its own row, ends the selection and restores the scroll', () => {
		const { sut, element, moved } = editing()
		element.scrollTop = 240
		sut.clicked(sut.artists[0])

		// A tap on the selected card, in its own row's band, ends the selection.
		sut.clicked(sut.artists[0])

		expect(sut.selected).toBeUndefined()
		expect(element.hasAttribute('data-moving')).toBe(false)
		expect(element.scrollTop).toBe(240)
		expect(moved).not.toHaveBeenCalled()
	})

	it('finds the row of an artist by its id, not by its identity', () => {
		const { sut } = editing()

		expect(sut.rowOf({ ...sut.artists[0] })).toBe('nearby')
		expect(sut.rowOf({ ...sut.artists[1] })).toBe('home')
	})

	it('a tap on the row the artist comes from moves nothing', () => {
		const { sut, element, moved } = editing()
		sut.clicked(sut.artists[0])

		sut.moveSelectedTo('nearby')

		expect(element.hasAttribute('data-moving')).toBe(false)
		expect(moved).not.toHaveBeenCalled()
	})

	it('a tap on another row moves the artist and opens the rows', () => {
		const { sut, element, moved } = editing()
		sut.clicked(sut.artists[0])

		sut.moveSelectedTo('away')

		expect(moved).toHaveBeenCalledOnce()
		expect((moved.mock.calls[0][0] as CustomEvent).detail.row).toBe('away')
		expect(element.hasAttribute('data-moving')).toBe(false)
	})

	it(`@spec ${SPEC} "Selection ends with edit mode"`, () => {
		const { sut, element } = editing()
		sut.clicked(sut.artists[0])

		sut.editing = false
		;(sut as unknown as { editingChanged(e: boolean): void }).editingChanged(
			false,
		)

		expect(sut.selected).toBeUndefined()
		expect(element.hasAttribute('data-moving')).toBe(false)
	})
})
