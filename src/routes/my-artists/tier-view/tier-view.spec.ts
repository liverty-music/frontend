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
		<div data-tier-row="away"><p class="tier-empty"></p></div>
		<button data-tier-artist="a1"></button>`
	const cancel = vi.fn()
	const animate = vi.fn(() => ({ cancel }))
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
	return { sut, animate, cancel, moved, demo }
}

describe("the Tier view's demonstration of a move", () => {
	it('carries the card again and again and moves nothing', async () => {
		const { animate, moved, demo } = view(false)

		demo()
		await tasksSettled()

		expect(animate).toHaveBeenCalledOnce()
		expect(animate).toHaveBeenCalledWith(
			expect.any(Array),
			expect.objectContaining({ iterations: Infinity }),
		)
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
		const { sut, cancel, demo } = view(false)
		demo()
		await tasksSettled()

		sut.detaching()

		expect(cancel).toHaveBeenCalledOnce()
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
