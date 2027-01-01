import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { ILogger, LogLevel, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import type {
	OpeningFilm,
	WaitingFilm,
} from '../../src/routes/welcome/opening/opening-film'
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
		wait: vi.fn<(film: WaitingFilm) => void>(),
		giveWay: vi.fn<(x: number, y: number) => void>(),
		play: vi.fn<(film: OpeningFilm, still: boolean) => void>(),
		setInView: vi.fn<(inView: boolean) => void>(),
		point: vi.fn(),
		press: vi.fn(),
		unpoint: vi.fn(),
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

/** A sound of 4 seconds, known by its name. */
const clip = (name: string) => ({ name, duration: 4 })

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
			film: clip(`the sound of ${film}`),
			tap: clip(`the tap of ${film}`),
		}))
		audio.playClip.mockReset().mockReturnValue(stopClip)
		warn.mockReset()
	})

	afterEach(async () => {
		await stop?.()
		stop = null
		vi.useRealTimers()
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
				'<welcome-opening film.bind="film" in-view.bind="inView" holds-page.from-view="held" film-seen.trigger="seen()" film-heard.trigger="heard()" see-hero.trigger="seeHero()"></welcome-opening>',
			)
			.component({ film, inView: true, held: false, seen, heard, seeHero })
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
		// From here on the test says how time passes.
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'performance'],
		})
		/** Lets `ms` pass, with everything that follows from it. */
		const settle = async (ms = 0) => {
			await vi.advanceTimersByTimeAsync(ms)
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
			page: fixture.component,
			/** The waiting picture, as the button it is. */
			tap: () => button('welcome-opening-tap'),
			on: () => button('welcome-opening-on'),
			words: () => host.querySelector('.welcome-opening-words'),
		}
	}

	/** The waiting picture of Beam or Signal is on the screen. */
	async function waiting(
		film: WaitingFilm = 'beam',
		options: { lng?: string } = {},
	) {
		const fake = fakePlayer()
		const opening = await render(fake, { film, ...options })
		fake.events.drawn()
		await opening.settle()
		return { fake, ...opening }
	}

	it(`@spec ${SPEC} "A film that plays by itself"`, async () => {
		const fake = fakePlayer()
		const { host, tap, page, settle } = await render(fake, { film: 'warp' })
		fake.events.drawn()
		await settle(10_000)
		expect(fake.player.play.mock.calls).toEqual([['warp', false]])
		expect(fake.player.wait).not.toHaveBeenCalled()
		expect(tap()).toBeNull()
		expect(page.held).toBe(false)
		// A film without a sound asks for none, and no control offers another film.
		expect(sounds.load).not.toHaveBeenCalled()
		expect(host.querySelector('button, input, label')).toBeNull()
	})

	describe('the waiting picture', () => {
		it(`@spec ${SPEC} "The waiting picture" stays until a tap`, async () => {
			const { fake, page, settle } = await waiting()
			await settle(60_000)
			expect(fake.player.wait.mock.calls).toEqual([['beam']])
			expect(fake.player.play).not.toHaveBeenCalled()
			expect(audio.unlock).not.toHaveBeenCalled()
			expect(page.held).toBe(false)
		})

		it(`@spec ${SPEC} "A tap starts Beam"`, async () => {
			const { fake, tap, page, settle } = await waiting('beam')
			tap()!.dispatchEvent(
				new MouseEvent('click', {
					bubbles: true,
					detail: 1,
					clientX: 40,
					clientY: 30,
				}),
			)
			// In the tap itself: a browser unlocks no sound later.
			expect(audio.unlock).toHaveBeenCalledTimes(1)
			expect(fake.player.giveWay.mock.calls).toEqual([[40, 30]])
			await settle()
			expect(fake.player.play.mock.calls).toEqual([['beam', false]])
			expect(page.held).toBe(true)
			expect(tap()).toBeNull()
		})

		it(`@spec ${SPEC} "A tap starts Signal"`, async () => {
			const { fake, tap, settle } = await waiting('signal')
			tap()!.click()
			await settle(299)
			expect(fake.player.play).not.toHaveBeenCalled()
			await settle(1)
			expect(fake.player.play.mock.calls).toEqual([['signal', false]])
		})

		it('hands the focus on when the button goes, so that Tab goes on from there', async () => {
			const { host, tap, settle } = await waiting()
			document.body.append(host.closest('div')!)
			tap()!.focus()
			tap()!.click()
			await settle()
			expect(document.activeElement).toBe(host)
		})

		it(`@spec ${SPEC} "The words appear"`, async () => {
			const { words, on, settle } = await waiting()
			expect(words()?.textContent).toBe('Tap to play')
			await settle(3999)
			expect(words()?.hasAttribute('data-shown')).toBe(false)
			expect(on()).toBeNull()
			await settle(1)
			expect(words()?.hasAttribute('data-shown')).toBe(true)
			expect(on()).not.toBeNull()
		})

		it(`@spec ${SPEC} "A tap before the words"`, async () => {
			const { fake, tap, words, on, settle } = await waiting()
			await settle(2000)
			tap()!.click()
			await settle(10_000)
			expect(fake.player.play).toHaveBeenCalledTimes(1)
			expect(words()).toBeNull()
			expect(on()).toBeNull()
		})

		it.each([
			['ja', 'Tap to play、オープニングを再生'],
			['en', 'Tap to play the opening'],
		])(`@spec ${SPEC} "The picture's name" in %s`, async (lng, name) => {
			const { tap, words } = await waiting('beam', { lng })
			expect(tap()?.getAttribute('aria-label')).toBe(name)
			expect(name.startsWith(words()!.textContent!)).toBe(true)
			// Read once, as the button's name.
			expect(words()?.getAttribute('aria-hidden')).toBe('true')
		})
	})

	describe('the sound', () => {
		it(`@spec ${SPEC} "Film and sound start together"`, async () => {
			const { fake, tap, heard, settle } = await waiting('signal')
			tap()!.click()
			await settle(300)
			fake.events.runs(0)
			expect(audio.playClip.mock.calls).toEqual([
				[clip('the sound of signal'), 0],
			])
			expect(heard).toHaveBeenCalledTimes(1)
		})

		it(`@spec ${SPEC} "The sound is not ready yet"`, async () => {
			sounds.load.mockImplementation(
				() =>
					new Promise((resolve) =>
						setTimeout(
							() => resolve({ film: clip('film'), tap: clip('tap') }),
							2000,
						),
					),
			)
			const { fake, tap, settle } = await waiting('beam')
			tap()!.click()
			await settle(999)
			expect(fake.player.play).not.toHaveBeenCalled()
			await settle(1)
			expect(fake.player.play).toHaveBeenCalledTimes(1)
			fake.events.runs(0)
			expect(audio.playClip).not.toHaveBeenCalled()
			await settle(1000)
			expect(audio.playClip.mock.calls).toEqual([[clip('film'), 1]])
		})

		it(`@spec ${SPEC} "The sound cannot be loaded"`, async () => {
			const cause = new TypeError('Failed to fetch')
			sounds.load.mockRejectedValue(cause)
			const { fake, tap, heard, settle } = await waiting()
			tap()!.click()
			await settle()
			fake.events.runs(0)
			expect(fake.player.play).toHaveBeenCalledTimes(1)
			expect(audio.playClip).not.toHaveBeenCalled()
			expect(heard).not.toHaveBeenCalled()
			expect(warn).toHaveBeenCalledWith(expect.any(String), { error: cause })
		})

		it(`@spec ${SPEC} "Sound Effects off"`, async () => {
			audio.muted = true
			const { fake, tap, heard, settle } = await waiting()
			tap()!.click()
			await settle()
			fake.events.runs(0)
			expect(fake.player.play).toHaveBeenCalledTimes(1)
			expect(audio.playClip).not.toHaveBeenCalled()
			expect(heard).not.toHaveBeenCalled()
		})

		it('stops with the screen, also when the screen goes while it loads', async () => {
			let answer!: (clips: object) => void
			sounds.load.mockReturnValue(
				new Promise((resolve) => {
					answer = resolve
				}),
			)
			const { fake, tap, settle } = await waiting()
			tap()!.click()
			await stop?.()
			stop = null
			answer({ film: clip('film'), tap: clip('tap') })
			await settle(2000)
			fake.events.runs(0)
			expect(fake.player.play).not.toHaveBeenCalled()
			expect(audio.playClip).not.toHaveBeenCalled()
		})

		// The route sends its sound-played event on `film-heard` alone.
		it(`@spec ${SPEC} "Hearing the film"`, async () => {
			const { fake, tap, heard, settle } = await waiting()
			expect(heard).not.toHaveBeenCalled()
			tap()!.click()
			await settle()
			fake.events.runs(0)
			fake.events.stands()
			fake.events.runs(4)
			fake.events.burst(5)
			expect(heard).toHaveBeenCalledTimes(1)
		})
	})

	describe('the page', () => {
		/** The visitor has started the film. */
		async function playing() {
			const opening = await waiting()
			opening.tap()!.click()
			await opening.settle()
			expect(opening.page.held).toBe(true)
			return opening
		}

		it(`@spec ${SPEC} "The name is complete"`, async () => {
			const { fake, page, settle } = await playing()
			fake.events.complete()
			await settle()
			expect(page.held).toBe(false)
		})

		it(`@spec ${SPEC} "A lost film releases the page"`, async () => {
			const { fake, page, settle } = await playing()
			fake.events.lost()
			await settle()
			expect(page.held).toBe(false)
		})

		it('is released when the film fails or the setting for motion changes', async () => {
			const first = await playing()
			first.fake.events.failed(new Error('no more'))
			await first.settle()
			expect(first.page.held).toBe(false)
			await stop?.()
			vi.useRealTimers()

			const second = await playing()
			animation.reducedMotion = true
			await second.settle()
			expect(second.page.held).toBe(false)
		})
	})

	// The route sends its opening-viewed event on `film-seen` alone.
	it(`@spec ${SPEC} "An assigned film" is told once, with the waiting picture`, async () => {
		const fake = fakePlayer()
		const { seen, tap, settle } = await render(fake)
		expect(seen).not.toHaveBeenCalled()
		fake.events.drawn()
		expect(seen).toHaveBeenCalledTimes(1)
		await settle()
		tap()!.click()
		await settle()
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

	it('offers the way on once the name is complete', async () => {
		const { fake, tap, on, seeHero, settle } = await waiting()
		tap()!.click()
		await settle()
		expect(on()).toBeNull()
		fake.events.complete()
		await settle()
		expect(on()?.getAttribute('aria-label')).toBe('Scroll down')
		on()!.click()
		expect(seeHero).toHaveBeenCalledTimes(1)
	})

	it('tells the player when it goes out of sight and comes back', async () => {
		const { fake, page, settle } = await waiting()
		page.inView = false
		await settle()
		page.inView = true
		await settle()
		expect(fake.player.setInView.mock.calls).toEqual([[true], [false], [true]])
	})

	it(`@spec ${SPEC} "Still picture"`, async () => {
		animation.reducedMotion = true
		const fake = fakePlayer()
		const { host, tap, on, settle } = await render(fake)
		fake.events.drawn()
		fake.events.complete()
		await settle(10_000)
		expect(fake.player.play.mock.calls).toEqual([['beam', true]])
		expect(fake.player.wait).not.toHaveBeenCalled()
		expect(tap()).toBeNull()
		expect(on()).not.toBeNull()
		expect(host.getAttribute('data-change')).toBe('fade')
	})

	it(`@spec ${SPEC} "A named still picture"`, async () => {
		animation.reducedMotion = true
		const fake = fakePlayer()
		const { tap, settle } = await render(fake, { film: 'warp' })
		fake.events.drawn()
		fake.events.complete()
		await settle(10_000)
		expect(fake.player.play.mock.calls).toEqual([['warp', true]])
		expect(fake.player.wait).not.toHaveBeenCalled()
		expect(tap()).toBeNull()
	})

	it('follows the reduced-motion setting while the opening is shown', async () => {
		const { fake, tap, settle } = await waiting()
		animation.reducedMotion = true
		await settle()
		expect(fake.player.play.mock.calls).toEqual([['beam', true]])
		expect(tap()).toBeNull()

		animation.reducedMotion = false
		await settle()
		expect(fake.player.wait).toHaveBeenCalledTimes(2)
		expect(tap()).not.toBeNull()
	})

	it.each([
		['beam', 'record', 'letters'],
		['signal', 'line', 'line'],
	] as const)(
		'gives %s its own change into Screen 1, before and after the film',
		async (film, before, afterwards) => {
			const { fake, host, tap, settle } = await waiting(film)
			expect(host.getAttribute('data-change')).toBe(before)
			tap()!.click()
			await settle(300)
			fake.events.complete()
			await settle()
			expect(host.getAttribute('data-change')).toBe(afterwards)
			// The name as text only fades.
			fake.events.lost()
			await settle()
			expect(host.getAttribute('data-change')).toBe('fade')
		},
	)

	it(`@spec ${SPEC} "The browser cannot draw the film"`, async () => {
		const cause = new Error('WebGL2 is unavailable')
		const { host, tap, on, settle } = await render({
			start: vi.fn(async () => {
				throw cause
			}),
		})
		await settle()
		expect(host.getAttribute('data-state')).toBe('standing-in')
		expect(host.hasAttribute('data-drawn')).toBe(false)
		expect(host.querySelector('p')?.textContent).toBe('Liverty Music')
		expect(tap()).toBeNull()
		expect(on()).not.toBeNull()
		expect(warn).toHaveBeenCalledWith(expect.any(String), { error: cause })
	})

	it(`@spec ${SPEC} "The film stops while it plays"`, async () => {
		const { fake, host, tap, settle } = await waiting()
		expect(host.getAttribute('data-drawn')).toBe('true')
		tap()!.click()
		await settle()
		// The text returns at once, and for good when the browser does not
		// give the drawing back.
		fake.events.lost()
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		fake.events.failed(new Error('not restored'))
		await settle()
		expect(host.hasAttribute('data-drawn')).toBe(false)
		expect(tap()).toBeNull()
		expect(fake.player.dispose).toHaveBeenCalled()
		expect(warn).toHaveBeenCalledTimes(1)
	})

	it(`@spec ${SPEC} "Screen reader"`, async () => {
		const { fake, host, tap, settle } = await waiting()
		tap()!.click()
		fake.events.complete()
		await settle()
		expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe(
			'true',
		)
		expect(host.textContent?.match(/liverty music/gi)).toHaveLength(1)
		const read = [...host.querySelectorAll('p, button')].map(
			(el) => el.getAttribute('aria-label') ?? el.textContent?.trim(),
		)
		expect(read).toEqual(['Liverty Music', 'Scroll down'])
	})

	it('names the way on in Japanese', async () => {
		const { on, settle } = await waiting('beam', { lng: 'ja' })
		await settle(4000)
		expect(on()?.getAttribute('aria-label')).toBe('下へスクロール')
	})

	it('hands a tap on the picture to the film, but none on a control', async () => {
		const { fake, host, tap, on, settle } = await waiting()
		tap()!.click()
		fake.events.complete()
		await settle()
		expect(fake.player.tap).not.toHaveBeenCalled()
		host.dispatchEvent(
			new MouseEvent('click', { bubbles: true, clientX: 40, clientY: 30 }),
		)
		expect(fake.player.tap.mock.calls).toEqual([[40, 30]])
		on()!.click()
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
