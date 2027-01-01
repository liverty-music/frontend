/**
 * The buttons of the bubble field as the template renders them: which bubbles
 * have one, where the focus goes, and the ring. The canvas is a double; the
 * physics engine, the template and `roving-focus` are the real ones. Keys and
 * clicks in a browser are in e2e/functional/discovery-bubble-buttons.spec.ts.
 */
import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ArtistBubbles } from '../../src/components/artist-bubbles/artist-bubbles'
import { RovingFocusCustomAttribute } from '../../src/custom-attributes/roving-focus'
import type { Artist } from '../../src/entities/artist'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import en from '../../src/locales/en/translation.json'
import { IAudioEngine } from '../../src/services/audio-engine'
import { createMockAnalytics } from '../helpers/mock-analytics'

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'

// A field of this size shows 30 bubbles (field-layout.ts).
const SIZE = { width: 412, height: 562 }

const artist = (i: number): Artist => ({
	id: `a${i}`,
	name: `ARTIST ${i}`,
	mbid: '',
})
const artists = (count: number) =>
	Array.from({ length: count }, (_, i) => artist(i))
const ghosts = (count: number): Artist[] =>
	Array.from({ length: count }, (_, i) => ({
		id: `__ghost__${i}`,
		name: '',
		mbid: '',
		isGhost: true,
	}))

/** A 2D context that takes every call and remembers the circles. */
function canvasContext() {
	const arcs: number[][] = []
	const gradient = { addColorStop: () => {} }
	const ctx = new Proxy(
		{
			arc: (...args: number[]) => arcs.push(args),
			measureText: (text: string) => ({ width: text.length * 8 }),
			createRadialGradient: () => gradient,
			createLinearGradient: () => gradient,
		} as Record<string, unknown>,
		{
			get: (target, key: string) => (key in target ? target[key] : () => {}),
			set: (target, key: string, value) => {
				target[key] = value
				return true
			},
		},
	)
	return { ctx: ctx as unknown as CanvasRenderingContext2D, arcs }
}

describe('the buttons of the bubble field', () => {
	let context: ReturnType<typeof canvasContext>
	let stop: (() => Promise<void>) | undefined

	beforeEach(() => {
		context = canvasContext()
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
			(() => context.ctx) as never,
		)
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
			...SIZE,
			top: 0,
			left: 0,
		} as DOMRect)
	})

	afterEach(async () => {
		await stop?.()
		stop = undefined
		vi.restoreAllMocks()
	})

	async function field(initial: Artist[]) {
		const fixture = await createFixture
			.html('<artist-bubbles artists.bind="artists"></artist-bubbles>')
			.component(
				class {
					public artists = initial
				},
			)
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng: 'en',
						resources: { en: { translation: en } },
					}
				}),
				ArtistBubbles,
				RovingFocusCustomAttribute,
				Registration.instance(IAnalyticsService, createMockAnalytics()),
				Registration.instance(IAudioEngine, {
					unlock: () => {},
					prepare: () => {},
					holdCreation: () => () => {},
					suspend: () => {},
					playTap: () => {},
					playLanding: () => {},
				}),
			)
			.build().started
		stop = async () => fixture.stop(true)
		const host = fixture.appHost.querySelector('artist-bubbles') as HTMLElement
		const shadow = host.shadowRoot as ShadowRoot
		const vm = CustomElement.for<ArtistBubbles>(host).viewModel
		const buttons = () => [...shadow.querySelectorAll('button')]
		const settled = async () => {
			await tasksSettled()
			// The roving focus marks its stop when the DOM reports the change.
			await new Promise((resolve) => setTimeout(resolve, 0))
		}
		// Physics loads after the element is attached.
		await vi.waitFor(() => expect((vm as any).physicsReady).toBe(true))
		await settled()
		return {
			vm,
			shadow,
			buttons,
			names: () => buttons().map((b) => b.textContent),
			focused: () => shadow.activeElement?.textContent,
			async show(next: Artist[]) {
				fixture.component.artists = next
				await settled()
			},
			settled,
		}
	}

	it(`@spec ${DISCOVERY} "Artists waiting out of sight"`, async () => {
		const all = artists(50)
		const view = await field(all)

		expect(view.names()).toEqual(all.slice(0, 30).map((a) => a.name))

		// The field's owner drops a followed artist: the 31st gets a bubble.
		await view.show(all.slice(1))

		expect(view.names()).toEqual(all.slice(1, 31).map((a) => a.name))
	})

	it(`@spec ${DISCOVERY} "Ghost placeholders"`, async () => {
		const view = await field(ghosts(30))

		expect(view.buttons()).toEqual([])

		const real = artists(30)
		await view.show(real)

		expect(view.names()).toEqual(real.map((a) => a.name))
	})

	it('is one tab stop', async () => {
		const view = await field(artists(3))

		expect(view.buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1])
	})

	it(`@spec ${DISCOVERY} "Moving through the bubbles"`, async () => {
		const view = await field(artists(3))
		const vm = view.vm as any
		const ring = () => {
			context.arcs.length = 0
			vm.render()
			return vm.physics.getBubbles().filter((b: any) => {
				const { x, y } = vm.shownAt(b)
				return context.arcs.some(
					(a) => a[0] === x && a[1] === y && a[2] === b.radius + 4,
				)
			})
		}
		// Past the first field's entrance, so every bubble is drawn.
		for (const b of vm.physics.getBubbles()) {
			b.entrance = undefined
			b.scale = 1
			b.opacity = 1
		}
		vm.pause()
		expect(ring()).toEqual([])

		view.buttons()[1].focus()

		expect(ring().map((b: any) => b.artist.name)).toEqual(['ARTIST 1'])

		view.buttons()[1].blur()

		expect(ring()).toEqual([])
	})

	it(`@spec ${DISCOVERY} "The focused bubble is pushed out of sight"`, async () => {
		const all = artists(30)
		const view = await field(all)
		view.buttons()[3].focus()

		// New artists take the lead: the last three and the fourth now wait
		// behind the 30 shown.
		const newer = [artist(100), artist(101), artist(102), artist(103)]
		await view.show([
			...newer,
			...all.filter((_, i) => i !== 3).slice(0, 26),
			all[3],
		])

		expect(view.names()).not.toContain('ARTIST 3')
		expect(view.focused()).toBe('ARTIST 4')
		expect(view.buttons().filter((b) => b.tabIndex === 0)).toHaveLength(1)
	})

	it('moves the focus to the first button when the last one leaves', async () => {
		const all = artists(3)
		const view = await field(all)
		view.buttons()[2].focus()

		await view.show(all.slice(0, 2))

		expect(view.focused()).toBe('ARTIST 0')
	})
})
