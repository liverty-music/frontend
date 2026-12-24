import { I18nConfiguration } from '@aurelia/i18n'
import {
	IRouter,
	NavigationStrategy,
	route,
	RouterConfiguration,
} from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SvgIcon } from '../svg-icon/svg-icon'
import { BottomNavBar } from './bottom-nav-bar'
import type { NavTab } from './bottom-nav-tab/bottom-nav-tab'

const page = (name: string) =>
	CustomElement.define({ name, template: `<p>${name}</p>` }, class {})
// A route loaded on demand, as the app's route table declares them.
const lazy = (name: string) =>
	new NavigationStrategy(async () => ({ [name]: page(name) }))

@route({
	routes: [
		{ path: '', redirectTo: 'a' },
		{ id: 'a', path: 'a', component: lazy('route-a') },
		{
			id: 'a-detail',
			path: 'a/:id',
			component: lazy('route-a-detail'),
			data: { section: 'a' },
		},
		{ id: 'hidden', path: 'hidden', component: lazy('route-hidden') },
		{ id: 'b', path: 'b', component: lazy('route-b') },
	],
})
class Root {
	public readonly tabs: NavTab[] = [
		{ id: 'a', path: 'a', icon: 'home', labelKey: 'nav.a' },
		{ id: 'b', path: 'b', icon: 'settings', labelKey: 'nav.b' },
	]
}

describe('BottomNavBar', () => {
	let fixture: Awaited<ReturnType<typeof createFixture>['started']>
	let router: IRouter

	const tabs = () => [...fixture.appHost.querySelectorAll('a.nav-tab')]

	beforeEach(async () => {
		window.history.replaceState(null, '', '/')
		fixture = await createFixture(
			'<au-viewport></au-viewport><bottom-nav-bar tabs.bind="tabs"></bottom-nav-bar>',
			Root,
			[
				RouterConfiguration,
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng: 'en',
						resources: { en: { translation: {} } },
						fallbackLng: 'en',
					}
				}),
				BottomNavBar,
				SvgIcon,
			],
		).started
		router = fixture.container.get(IRouter)
		await tasksSettled()
	})

	afterEach(async () => {
		await fixture.stop(true)
	})

	it('follows a tab on Space as on a tap', async () => {
		const space = new KeyboardEvent('keydown', {
			key: ' ',
			bubbles: true,
			cancelable: true,
		})
		tabs()[1].dispatchEvent(space)
		await vi.waitFor(() =>
			expect(fixture.appHost.querySelector('route-b')).not.toBeNull(),
		)
		expect(space.defaultPrevented).toBe(true)

		// Other keys are left to the browser.
		const other = new KeyboardEvent('keydown', {
			key: 'a',
			bubbles: true,
			cancelable: true,
		})
		tabs()[0].dispatchEvent(other)
		expect(other.defaultPrevented).toBe(false)
	})

	it('renders the tabs it is given in their order, named by route id', () => {
		expect(tabs().map((t) => t.getAttribute('data-nav'))).toEqual(['a', 'b'])
	})

	it('links each tab to its route’s path', () => {
		expect(
			tabs().map((t) => new URL(t.getAttribute('href') ?? '').pathname),
		).toEqual(['/a', '/b'])
	})

	it('renders the icon and label of the tab', () => {
		const [first] = tabs()
		const icon = CustomElement.for<SvgIcon>(
			first.querySelector('svg-icon') as HTMLElement,
		)
		// The tab of the displayed route is selected: the filled form.
		expect(icon.viewModel.name).toBe('home-filled')
		expect(first.querySelector('.nav-label')?.textContent).toBe('nav.a')
	})

	it('highlights the tab of the displayed route or of its section, and no other', async () => {
		await router.load('b')
		await tasksSettled()
		expect(tabs().map((t) => t.getAttribute('data-active'))).toEqual([
			'false',
			'true',
		])

		await router.load('a/1')
		await tasksSettled()
		expect(tabs().map((t) => t.getAttribute('data-active'))).toEqual([
			'true',
			'false',
		])

		await router.load('hidden')
		await tasksSettled()
		expect(tabs().map((t) => t.getAttribute('data-active'))).toEqual([
			'false',
			'false',
		])
	})

	describe('the hop of the selected icon', () => {
		const icons = () =>
			tabs().map((t) => t.querySelector('svg-icon') as HTMLElement)
		const hops = () => icons().map((i) => i.dataset.hop === 'true')
		const names = () =>
			icons().map((i) => CustomElement.for<SvgIcon>(i).viewModel.name)

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Opening the app"
		it('shows the first tab filled, without a hop', () => {
			expect(names()).toEqual(['home-filled', 'settings'])
			expect(hops()).toEqual([false, false])
		})

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Selecting My Artists"
		it('fills the tapped tab and hops it once', async () => {
			;(tabs()[1] as HTMLElement).click()
			await vi.waitFor(() => expect(hops()).toEqual([false, true]))
			expect(names()).toEqual(['home', 'settings-filled'])

			icons()[1].dispatchEvent(new Event('animationend', { bubbles: true }))
			await tasksSettled()
			expect(hops()).toEqual([false, false])
		})

		it('does not hop for a route the fan reached without the tab', async () => {
			await router.load('b')
			await tasksSettled()
			expect(names()).toEqual(['home', 'settings-filled'])
			expect(hops()).toEqual([false, false])
		})

		it.each([
			[
				'failed to load',
				() =>
					vi
						.spyOn(router, 'load')
						.mockRejectedValueOnce(new Error('load failed')),
			],
			[
				'was redirected or cancelled',
				() => vi.spyOn(router, 'load').mockResolvedValueOnce(false),
			],
		])('does not hop later for a tap whose route %s', async (_, arrange) => {
			arrange()
			;(tabs()[1] as HTMLElement).click()
			await new Promise((r) => setTimeout(r, 0))
			await router.load('b')
			await tasksSettled()
			expect(names()).toEqual(['home', 'settings-filled'])
			expect(hops()).toEqual([false, false])
		})
	})

	describe('a tab switch inside a View Transition', () => {
		const unhandled: unknown[] = []
		const onUnhandled = (reason: unknown) => unhandled.push(reason)

		// Chromium skips a transition (e.g. a failed prepaint check) by
		// rejecting `ready`; it still runs the update callback, whose promise
		// settles `updateCallbackDone` and `finished`.
		const skippingTransition = (update: () => Promise<void>) => {
			const done = update()
			return {
				ready: Promise.reject(
					new DOMException('Transition was skipped', 'InvalidStateError'),
				),
				updateCallbackDone: done,
				finished: done,
			}
		}

		const settle = () => new Promise((r) => setTimeout(r, 0))
		const original = document.startViewTransition

		beforeEach(() => {
			unhandled.length = 0
			globalThis.process.on('unhandledRejection', onUnhandled)
			Object.assign(document, { startViewTransition: skippingTransition })
		})

		afterEach(() => {
			globalThis.process.off('unhandledRejection', onUnhandled)
			Object.assign(document, { startViewTransition: original })
		})

		it('changes the route and leaves no unhandled rejection when the browser skips it', async () => {
			tabs()[1].dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true }),
			)
			await vi.waitFor(() =>
				expect(fixture.appHost.querySelector('route-b')).not.toBeNull(),
			)
			await settle()
			expect(unhandled).toEqual([])
		})

		it('leaves no unhandled rejection when the route load fails', async () => {
			vi.spyOn(router, 'load').mockRejectedValueOnce(new Error('load failed'))
			tabs()[1].dispatchEvent(
				new MouseEvent('click', { bubbles: true, cancelable: true }),
			)
			await settle()
			await settle()
			expect(router.load).toHaveBeenCalledWith('b')
			expect(unhandled).toEqual([])
		})
	})
})
