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
import { IOpeningSoundLoader } from '../../src/routes/welcome/opening/opening-sound-loader'
import { WelcomeOpening } from '../../src/routes/welcome/welcome-opening'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { IAudioEngine } from '../../src/services/audio-engine'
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
	const stopClip = vi.fn()
	const audio = {
		muted: false,
		unlock: vi.fn(),
		playClip: vi.fn(),
	}
	const sounds = {
		has: (film: OpeningFilm) => film === 'beam' || film === 'signal',
		load: vi.fn(),
	}
	const warn = vi.fn()
	let stop: (() => Promise<unknown>) | null = null

	beforeEach(() => {
		animation.reducedMotion = false
		stopClip.mockReset()
		audio.muted = false
		audio.unlock.mockReset()
		sounds.load.mockReset().mockImplementation(async (film: OpeningFilm) => ({
			film: `the sound of ${film}`,
			tap: `the tap of ${film}`,
		}))
		audio.playClip.mockReset().mockReturnValue(stopClip)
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
		{ film = 'beam', lng = 'en' }: { film?: OpeningFilm; lng?: string } = {},
	) {
		const seen = vi.fn()
		const heard = vi.fn()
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
				'<welcome-opening film.bind="film" film-seen.trigger="seen()" film-heard.trigger="heard()" see-hero.trigger="seeHero()"></welcome-opening>',
			)
			.component({ film, seen, heard, seeHero })
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng,
						fallbackLng: 'en',
						resources: { ja: { translation: ja }, en: { translation: en } },
					}
				}),
				WelcomeOpening,
				SvgIcon,
				Registration.instance(IOpeningPlayerLoader, loader),
				Registration.instance(IAnimationPreference, animation),
				Registration.instance(IAudioEngine, audio),
				Registration.instance(IOpeningSoundLoader, sounds),
				Registration.instance(ILogger, logger),
			)
			.build().started
		stop = async () => fixture.stop(true)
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
			seen,
			heard,
			seeHero,
			sound: () => button('welcome-opening-sound'),
			pause: () => button('welcome-opening-pause'),
			on: () => button('welcome-opening-on'),
		}
	}

	it('plays the film it is given, and offers no other', async () => {
		const fake = fakePlayer()
		const { host } = await render(fake, { film: 'warp' })
		expect(fake.player.play.mock.calls).toEqual([['warp', false]])
		expect(host.querySelector('input, label, [role="tab"]')).toBeNull()
	})

	describe('the sound', () => {
		/** Beam or Signal plays, and the control is there. */
		async function playing(film: OpeningFilm = 'signal') {
			const fake = fakePlayer()
			const opening = await render(fake, { film })
			fake.events.drawn()
			fake.events.runs(0)
			await opening.settle()
			return { fake, ...opening }
		}
		const name = (button: HTMLButtonElement | null) =>
			button?.getAttribute('aria-label')

		it(`@spec ${SPEC} "Welcome opens silently"`, async () => {
			const first = await playing()
			expect(name(first.sound())).toBe('Sound is off')
			expect(sounds.load).not.toHaveBeenCalled()
			first.sound()!.click()
			await first.settle()
			expect(name(first.sound())).toBe('Sound is on')
			await stop?.()
			audio.playClip.mockClear()

			const second = await playing()
			expect(name(second.sound())).toBe('Sound is off')
			expect(audio.playClip).not.toHaveBeenCalled()
		})

		it(`@spec ${SPEC} "Turning the sound on"`, async () => {
			const { fake, sound, settle } = await playing()
			sound()!.click()
			// In the tap itself: a browser unlocks no sound later.
			expect(audio.unlock).toHaveBeenCalledTimes(1)
			await settle()
			expect(fake.player.play.mock.calls).toEqual([
				['signal', false],
				['signal', false],
			])
			fake.events.stands()
			fake.events.runs(0)
			expect(audio.playClip.mock.calls).toEqual([['the sound of signal', 0]])
		})

		it(`@spec ${SPEC} "Turning the sound off"`, async () => {
			const { fake, sound, settle } = await playing()
			sound()!.click()
			await settle()
			fake.events.runs(0)
			fake.player.play.mockClear()
			sound()!.click()
			await settle()
			expect(stopClip).toHaveBeenCalledTimes(1)
			expect(name(sound())).toBe('Sound is off')
			// The film hears nothing of it.
			expect(fake.player.play).not.toHaveBeenCalled()
			expect(fake.player.pause).not.toHaveBeenCalled()
		})

		it(`@spec ${SPEC} "A film without a sound"`, async () => {
			const { pause, sound } = await playing('horizon')
			expect(pause()).not.toBeNull()
			expect(sound()).toBeNull()
		})

		it(`@spec ${SPEC} "Sound Effects off"`, async () => {
			audio.muted = true
			const { pause, sound } = await playing('beam')
			expect(pause()).not.toBeNull()
			expect(sound()).toBeNull()
		})

		it(`@spec ${SPEC} "The sound cannot be loaded"`, async () => {
			const { fake, heard, sound, settle } = await playing()
			const cause = new TypeError('Failed to fetch')
			sounds.load.mockRejectedValue(cause)
			sound()!.click()
			await settle()
			expect(name(sound())).toBe('Sound is off')
			expect(fake.player.play).toHaveBeenCalledTimes(1)
			expect(heard).not.toHaveBeenCalled()
			expect(warn).toHaveBeenCalledWith(expect.any(String), { error: cause })
		})

		it(`@spec ${SPEC} "The sound ends the pause"`, async () => {
			const { fake, pause, sound, settle } = await playing('beam')
			pause()!.click()
			await settle()
			expect(name(pause())).toBe('Play')
			sound()!.click()
			await settle()
			expect(fake.player.play).toHaveBeenLastCalledWith('beam', false)
			expect(name(pause())).toBe('Pause')
			expect(name(sound())).toBe('Sound is on')
		})

		it(`@spec ${SPEC} "The sound is not ready yet"`, async () => {
			const { fake, sound, settle } = await playing()
			let ready!: (clips: object) => void
			sounds.load.mockReturnValue(
				new Promise((resolve) => {
					ready = resolve
				}),
			)
			sound()!.click()
			await settle()
			fake.events.runs(1)
			expect(name(sound())).toBe('Sound is off')
			expect(audio.playClip).not.toHaveBeenCalled()
			expect(fake.player.play).toHaveBeenCalledTimes(1)

			ready({ film: 'clip', tap: 'clip' })
			await settle()
			expect(name(sound())).toBe('Sound is on')
			expect(fake.player.play).toHaveBeenCalledTimes(2)
			fake.events.runs(0)
			expect(audio.playClip.mock.calls).toEqual([['clip', 0]])
		})

		it('asks for the sound once while it loads', async () => {
			const { sound, settle } = await playing()
			sound()!.click()
			sound()!.click()
			await settle()
			expect(sounds.load).toHaveBeenCalledTimes(1)
			expect(name(sound())).toBe('Sound is on')
		})

		it('stops with the screen, also when the screen goes while it loads', async () => {
			const { fake, sound, settle } = await playing()
			let answer!: (clips: object) => void
			sounds.load.mockReturnValue(
				new Promise((resolve) => {
					answer = resolve
				}),
			)
			sound()!.click()
			await stop?.()
			stop = null
			answer({ film: 'clip', tap: 'clip' })
			await settle()
			fake.events.runs(0)
			expect(audio.playClip).not.toHaveBeenCalled()
		})

		// The route sends its sound-played event on `film-heard` alone.
		it(`@spec ${SPEC} "Hearing the film"`, async () => {
			const { fake, heard, sound, settle } = await playing()
			expect(heard).not.toHaveBeenCalled()
			for (const _ of ['on', 'off', 'on again']) {
				sound()!.click()
				await settle()
				fake.events.runs(0)
			}
			expect(heard).toHaveBeenCalledTimes(1)
		})
	})

	// The route sends its opening-viewed event on `film-seen` alone.
	it('tells once that the first picture was drawn', async () => {
		const fake = fakePlayer()
		const { seen } = await render(fake)
		expect(seen).not.toHaveBeenCalled()
		fake.events.drawn()
		fake.events.lost()
		fake.events.drawn()
		expect(seen).toHaveBeenCalledTimes(1)
	})

	it(`@spec ${SPEC} "A still picture is not counted"`, async () => {
		animation.reducedMotion = true
		const fake = fakePlayer()
		const { seen } = await render(fake)
		fake.events.drawn()
		expect(seen).not.toHaveBeenCalled()
	})

	it('offers the way on once the name is complete, and takes it back while the film starts over', async () => {
		const fake = fakePlayer()
		const { sound, on, seeHero, settle } = await render(fake)
		fake.events.drawn()
		await settle()
		expect(on()).toBeNull()
		fake.events.complete()
		await settle()
		expect(on()?.getAttribute('aria-label')).toBe('Scroll down')
		on()!.click()
		expect(seeHero).toHaveBeenCalledTimes(1)
		sound()!.click()
		await settle()
		expect(on()).toBeNull()
	})

	it(`@spec ${SPEC} "Pause and continue"`, async () => {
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

	// @spec components/infrastructure/fan/web/route/welcome "Still picture"
	it('asks for a still picture under reduced motion, without a pause or sound control', async () => {
		animation.reducedMotion = true
		const fake = fakePlayer()
		const { pause, sound, on, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle()
		expect(fake.player.play.mock.calls).toEqual([['beam', true]])
		expect(pause()).toBeNull()
		expect(sound()).toBeNull()
		expect(on()).not.toBeNull()
	})

	it('follows the reduced-motion setting while the opening is shown', async () => {
		const fake = fakePlayer()
		const { pause, settle } = await render(fake)
		fake.events.drawn()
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
		const { host, pause, sound, on, settle } = await render({
			start: vi.fn(async () => {
				throw cause
			}),
		})
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		expect(host.querySelector('p')?.textContent).toBe('Liverty Music')
		expect(pause()).toBeNull()
		expect(sound()).toBeNull()
		expect(on()).not.toBeNull()
		expect(warn).toHaveBeenCalledWith(expect.any(String), { error: cause })
	})

	it(`@spec ${SPEC} "The film stops while it plays"`, async () => {
		const fake = fakePlayer()
		const { host, pause, sound, settle } = await render(fake)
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
		expect(pause()).toBeNull()
		expect(sound()).toBeNull()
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
		const read = [...host.querySelectorAll('p, button')].map(
			(el) => el.getAttribute('aria-label') ?? el.textContent?.trim(),
		)
		expect(read).toEqual([
			'Liverty Music',
			'Sound is off',
			'Scroll down',
			'Pause',
		])
	})

	it('names its controls in Japanese', async () => {
		const fake = fakePlayer()
		const { pause, sound, on, settle } = await render(fake, { lng: 'ja' })
		fake.events.drawn()
		fake.events.complete()
		await settle()
		expect(pause()?.getAttribute('aria-label')).toBe('一時停止')
		expect(on()?.getAttribute('aria-label')).toBe('下へスクロール')
		expect(sound()?.getAttribute('aria-label')).toBe('サウンドはオフ')
		sound()!.click()
		await settle()
		expect(sound()?.getAttribute('aria-label')).toBe('サウンドはオン')
	})

	it('hands a tap on the picture to the film, but none on a control', async () => {
		const fake = fakePlayer()
		const { host, pause, on, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle()
		host.dispatchEvent(
			new MouseEvent('click', { bubbles: true, clientX: 40, clientY: 30 }),
		)
		expect(fake.player.tap.mock.calls).toEqual([[40, 30]])
		on()!.click()
		pause()!.click()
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
