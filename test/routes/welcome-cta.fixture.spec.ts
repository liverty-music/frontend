import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import { WelcomeCta } from '../../src/routes/welcome/welcome-cta'

describe('welcome-cta', () => {
	it.each([
		['welcome-get-started', 'get-started'],
		['welcome-login', 'login'],
	])(
		'the %s button asks the parent with a %s event and stays busy until the parent settles',
		async (testId, eventName) => {
			let settle: () => void = () => {}
			const handler = vi.fn((event: CustomEvent) =>
				event.detail.waitUntil(
					new Promise<void>((resolve) => {
						settle = resolve
					}),
				),
			)
			const fixture = await createFixture
				.html(
					`<welcome-cta ${eventName}.trigger="handler($event)"></welcome-cta>`,
				)
				.component(
					class {
						public handler = handler
					},
				)
				.deps(WelcomeCta, BusyOnClickCustomAttribute)
				.build().started
			await tasksSettled()

			const button = fixture.appHost.querySelector<HTMLElement>(
				`[data-testid="${testId}"]`,
			)
			button?.click()
			expect(handler).toHaveBeenCalledTimes(1)
			expect(button?.hasAttribute('data-busy')).toBe(true)
			settle()
			await new Promise((r) => setTimeout(r, 0))
			expect(button?.hasAttribute('data-busy')).toBe(false)
		},
	)

	describe('the line for a friend from a shared image', () => {
		const SPEC = 'components/infrastructure/fan/web/route/welcome'

		async function openAt(search: string) {
			window.history.replaceState(null, '', `/welcome${search}`)
			const fixture = await createFixture
				.html('<welcome-cta></welcome-cta>')
				.component(class {})
				.deps(WelcomeCta, BusyOnClickCustomAttribute)
				.build().started
			await tasksSettled()
			return fixture.appHost.querySelector('[data-testid="welcome-share-note"]')
		}

		afterEach(() => window.history.replaceState(null, '', '/'))

		it(`@spec ${SPEC} "From a tier list on X"`, async () => {
			const note = await openAt(
				'?utm_source=share&utm_medium=fan&utm_campaign=tier',
			)

			// Next to the primary action: the item right before [Get Started].
			expect(note?.nextElementSibling?.getAttribute('data-testid')).toBe(
				'welcome-get-started',
			)
		})

		it(`@spec ${SPEC} "From a Timetable share"`, async () => {
			expect(
				await openAt('?utm_source=share&utm_campaign=timetable'),
			).toBeNull()
		})

		it.each([
			['no campaign values', ''],
			['a shared app address', '?utm_source=share&utm_campaign=app'],
			['a shared concert', '?utm_source=share&utm_campaign=concert'],
			['another source', '?utm_source=ad&utm_campaign=tier'],
		])(`@spec ${SPEC} "Any other visitor" (%s)`, async (_, search) => {
			expect(await openAt(search)).toBeNull()
		})
	})

	// @spec components/infrastructure/fan/web/route/welcome "No alternative auth methods displayed"
	it('offers the two buttons, and no field or other way to sign in', async () => {
		const fixture = await createFixture
			.html('<welcome-cta></welcome-cta>')
			.component(class {})
			.deps(WelcomeCta, BusyOnClickCustomAttribute)
			.build().started
		await tasksSettled()
		expect(
			Array.from(
				fixture.appHost.querySelectorAll('a, button, input, form'),
				(el) => el.getAttribute('data-testid'),
			),
		).toEqual(['welcome-get-started', 'welcome-login', 'welcome-cant-sign-in'])
	})

	it('does not go busy when no parent waits', async () => {
		const fixture = await createFixture
			.html('<welcome-cta></welcome-cta>')
			.component(class {})
			.deps(WelcomeCta, BusyOnClickCustomAttribute)
			.build().started
		await tasksSettled()
		const button = fixture.appHost.querySelector<HTMLElement>(
			'[data-testid="welcome-login"]',
		)
		button?.click()
		expect(button?.hasAttribute('data-busy')).toBe(false)
	})
})
