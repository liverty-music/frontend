import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { ILogger, LogLevel, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import type { OpeningFilm } from '../../src/routes/welcome/opening/opening-film'
import type {
	OpeningEvents,
	OpeningPlayback,
} from '../../src/routes/welcome/opening/opening-player'
import { IOpeningPlayerLoader } from '../../src/routes/welcome/opening/opening-player-loader'
import { WelcomeFilmTabs } from '../../src/routes/welcome/welcome-film-tabs'
import { WelcomeOpening } from '../../src/routes/welcome/welcome-opening'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { createMockLogger } from '../helpers/mock-logger'

const SPEC = 'components/infrastructure/fan/web/route/welcome'

/** A player that draws nothing: it records what it is told, and the test plays its part. */
function fakePlayer() {
	let events!: OpeningEvents
	const player = {
		play: vi.fn<(film: OpeningFilm, still: boolean) => void>(),
		pause: vi.fn(),
		resume: vi.fn(),
		setInView: vi.fn(),
		setScrolled: vi.fn(),
		point: vi.fn(),
		tap: vi.fn(),
		dispose: vi.fn(),
	} satisfies OpeningPlayback
	return {
		player,
		start: vi.fn(async (_: HTMLCanvasElement, given: OpeningEvents) => {
			events = given
			return player
		}),
		get events() {
			return events
		},
	}
}

class NoIntersectionObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

describe('welcome opening', () => {
	const animation = { reducedMotion: false }
	const warn = vi.fn()
	let stop: (() => Promise<unknown>) | null = null

	beforeEach(() => {
		animation.reducedMotion = false
		warn.mockReset()
		vi.stubGlobal('IntersectionObserver', NoIntersectionObserver)
	})

	afterEach(async () => {
		await stop?.()
		stop = null
		vi.unstubAllGlobals()
	})

	async function render(
		loader: Pick<ReturnType<typeof fakePlayer>, 'start'>,
		lng = 'en',
	) {
		const selected: OpeningFilm[] = []
		const seeHero = vi.fn()
		// Aurelia's development build, which Vitest runs, reads the root's level.
		const silent = createMockLogger()
		const logger = {
			...silent,
			root: { config: { level: LogLevel.none } },
			scopeTo: (name: string) =>
				name === 'WelcomeOpening' ? { ...silent, warn } : silent,
		}
		const fixture = await createFixture
			.html(
				'<welcome-opening film-select.trigger="selected.push($event.detail)" see-hero.trigger="seeHero()"></welcome-opening>',
			)
			.component({ selected, seeHero })
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng,
						fallbackLng: 'en',
						resources: { ja: { translation: ja }, en: { translation: en } },
					}
				}),
				WelcomeOpening,
				WelcomeFilmTabs,
				SvgIcon,
				Registration.instance(IOpeningPlayerLoader, loader),
				Registration.instance(IAnimationPreference, animation),
				Registration.instance(ILogger, logger),
			)
			.build().started
		stop = () => fixture.stop(true)
		const settle = async () => {
			// The loader's promise, then the DOM.
			await new Promise((resolve) => setTimeout(resolve))
			await tasksSettled()
		}
		await settle()
		const host = fixture.appHost.querySelector('welcome-opening')!
		const button = (id: string) =>
			host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)
		return {
			host,
			settle,
			selected,
			seeHero,
			radios: () => [...host.querySelectorAll('input')],
			tab: (name: string) =>
				[...host.querySelectorAll('label')].find(
					(l) => l.textContent?.trim() === name,
				)!,
			pause: () => button('welcome-opening-pause'),
			on: () => button('welcome-opening-on'),
		}
	}

	it(`@spec ${SPEC} "Horizon plays first"`, async () => {
		const fake = fakePlayer()
		const { host, radios } = await render(fake)
		expect(
			[...host.querySelectorAll('label')].map((l) => l.textContent?.trim()),
		).toEqual(['Horizon', 'Scratch', 'Beam', 'Signal', 'Cross', 'Warp'])
		expect(radios().map((r) => r.checked)).toEqual([
			true,
			false,
			false,
			false,
			false,
			false,
		])
		expect(fake.player.play.mock.calls).toEqual([['horizon', false]])
	})

	it(`@spec ${SPEC} "Horizon plays first" after another film on an earlier visit`, async () => {
		const first = await render(fakePlayer())
		first.tab('Warp').click()
		await first.settle()
		await stop?.()
		const fake = fakePlayer()
		const second = await render(fake)
		expect(second.radios()[0].checked).toBe(true)
		expect(fake.player.play.mock.calls).toEqual([['horizon', false]])
	})

	it(`@spec ${SPEC} "Another film"`, async () => {
		const fake = fakePlayer()
		const { tab, radios, selected, settle } = await render(fake)
		const address = location.href
		tab('Scratch').click()
		await settle()
		expect(fake.player.play).toHaveBeenLastCalledWith('scratch', false)
		expect(fake.player.play).toHaveBeenCalledTimes(2)
		expect(
			radios()
				.map((r) => r.checked)
				.indexOf(true),
		).toBe(1)
		expect(selected).toEqual(['scratch'])
		expect(location.href).toBe(address)
	})

	// The route sends its film-selected event on `film-select` alone.
	// @spec components/infrastructure/fan/web/route/welcome "The same film again"
	// @spec components/infrastructure/fan/web/route/welcome "Playing the same film again"
	it('plays the selected film again without telling of a choice', async () => {
		const fake = fakePlayer()
		const { tab, selected, settle } = await render(fake)
		tab('Horizon').click()
		await settle()
		expect(fake.player.play.mock.calls).toEqual([
			['horizon', false],
			['horizon', false],
		])
		// Nobody hears of another film.
		expect(selected).toEqual([])
	})

	it('offers the way on once the name is complete, and takes it back while a film starts over', async () => {
		const fake = fakePlayer()
		const { tab, on, seeHero, settle } = await render(fake)
		fake.events.drawn()
		await settle()
		expect(on()).toBeNull()
		fake.events.complete()
		await settle()
		expect(on()?.getAttribute('aria-label')).toBe('Scroll down')
		on()!.click()
		expect(seeHero).toHaveBeenCalledTimes(1)
		tab('Beam').click()
		await settle()
		expect(on()).toBeNull()
	})

	it('pauses and goes on, and the control says which', async () => {
		const fake = fakePlayer()
		const { pause, settle } = await render(fake)
		// Nothing plays yet.
		expect(pause()).toBeNull()
		fake.events.drawn()
		await settle()
		expect(pause()?.getAttribute('aria-label')).toBe('Pause')
		pause()!.click()
		await settle()
		expect(fake.player.pause).toHaveBeenCalledTimes(1)
		expect(pause()?.getAttribute('aria-label')).toBe('Play')
		pause()!.click()
		await settle()
		expect(fake.player.resume).toHaveBeenCalledTimes(1)
		expect(pause()?.getAttribute('aria-label')).toBe('Pause')
	})

	it(`@spec ${SPEC} "A tab ends the pause"`, async () => {
		const fake = fakePlayer()
		const { pause, tab, settle } = await render(fake)
		fake.events.drawn()
		await settle()
		pause()!.click()
		await settle()
		tab('Cross').click()
		await settle()
		expect(fake.player.play).toHaveBeenLastCalledWith('cross', false)
		expect(pause()?.getAttribute('aria-label')).toBe('Pause')
	})

	// @spec components/infrastructure/fan/web/route/welcome "Still picture"
	// @spec components/infrastructure/fan/web/route/welcome "Switching still pictures"
	it('asks for still pictures under reduced motion, without a pause control', async () => {
		animation.reducedMotion = true
		const fake = fakePlayer()
		const { pause, on, tab, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle()
		expect(fake.player.play.mock.calls).toEqual([['horizon', true]])
		expect(pause()).toBeNull()
		expect(on()).not.toBeNull()
		tab('Beam').click()
		await settle()
		expect(fake.player.play).toHaveBeenLastCalledWith('beam', true)
	})

	it('follows the reduced-motion setting while the opening is shown', async () => {
		const fake = fakePlayer()
		const { pause, tab, settle } = await render(fake)
		fake.events.drawn()
		tab('Beam').click()
		await settle()
		expect(pause()).not.toBeNull()

		animation.reducedMotion = true
		await settle()
		expect(fake.player.play).toHaveBeenLastCalledWith('beam', true)
		expect(pause()).toBeNull()

		animation.reducedMotion = false
		await settle()
		expect(fake.player.play).toHaveBeenLastCalledWith('beam', false)
		expect(pause()).not.toBeNull()
	})

	it('shows the text alone when the film cannot start, and says why', async () => {
		const cause = new Error('WebGL2 is unavailable')
		const { host, pause, on, settle } = await render({
			start: vi.fn(async () => {
				throw cause
			}),
		})
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		expect(host.querySelector('p')?.textContent).toBe('Liverty Music')
		expect(host.querySelector('welcome-film-tabs')).toBeNull()
		expect(pause()).toBeNull()
		expect(on()).not.toBeNull()
		expect(warn).toHaveBeenCalledWith(expect.any(String), { error: cause })
	})

	it(`@spec ${SPEC} "The film stops while it plays"`, async () => {
		const fake = fakePlayer()
		const { host, pause, settle } = await render(fake)
		fake.events.drawn()
		await settle()
		expect(host.getAttribute('data-drawn')).toBe('true')
		// The text returns at once, and for good when the browser does not
		// give the drawing back.
		fake.events.lost()
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		fake.events.failed(new Error('not restored'))
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		expect(host.querySelector('welcome-film-tabs')).toBeNull()
		expect(pause()).toBeNull()
		expect(fake.player.dispose).toHaveBeenCalled()
		expect(warn).toHaveBeenCalledTimes(1)
	})

	it(`@spec ${SPEC} "Screen reader"`, async () => {
		const fake = fakePlayer()
		const { host, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle()
		expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe(
			'true',
		)
		expect(host.textContent?.match(/liverty music/gi)).toHaveLength(1)
		// The name comes first, then the controls, each with a name of its own.
		const read = [...host.querySelectorAll('p, button, input')].map(
			(el) =>
				el.getAttribute('aria-label') ??
				el.closest('p, label')?.textContent?.trim(),
		)
		expect(read).toEqual([
			'Liverty Music',
			'Scroll down',
			'Pause',
			'Horizon',
			'Scratch',
			'Beam',
			'Signal',
			'Cross',
			'Warp',
		])
	})

	it('names its controls in Japanese and keeps the names of the films', async () => {
		const fake = fakePlayer()
		const { host, pause, on, settle } = await render(fake, 'ja')
		fake.events.drawn()
		fake.events.complete()
		await settle()
		expect(pause()?.getAttribute('aria-label')).toBe('一時停止')
		expect(on()?.getAttribute('aria-label')).toBe('下へスクロール')
		expect(host.querySelector('legend')?.textContent).toBe('オープニング映像')
		expect(host.querySelector('label')?.textContent?.trim()).toBe('Horizon')
	})

	it('hands a tap on the picture to the film, but none on a control', async () => {
		const fake = fakePlayer()
		const { host, tab, on, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle()
		host.dispatchEvent(
			new MouseEvent('click', { bubbles: true, clientX: 40, clientY: 30 }),
		)
		expect(fake.player.tap.mock.calls).toEqual([[40, 30]])
		on()!.click()
		tab('Beam').click()
		expect(fake.player.tap).toHaveBeenCalledTimes(1)
	})

	it('gives the player back when the screen goes, also while it still starts', async () => {
		const fake = fakePlayer()
		await render(fake)
		await stop?.()
		stop = null
		expect(fake.player.dispose).toHaveBeenCalledTimes(1)
	})
})
