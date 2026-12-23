import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { resolve } from 'aurelia'
import { describe, expect, it } from 'vitest'

import { OnboardingProgress } from '../../src/components/onboarding-progress/onboarding-progress'
import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import ja from '../../src/locales/ja/translation.json'
import { IPageHeaderSlot } from '../../src/services/page-header-slot'

// The shell's header (with its slot before the bell) and Discovery's progress,
// wired as app-shell.html and discovery-route.html wire them.
const TEMPLATE = `
	<header if.bind="headerShown">
		<h1>Discovery</h1>
		<span class="page-header-trailing" ref="headerSlot.element"></span>
		<button class="bell">bell</button>
	</header>
	<onboarding-progress
		if.bind="showProgress && headerSlot.element"
		portal="target.bind: headerSlot.element"
		value.bind="readiness"
	></onboarding-progress>
	<main class="discovery-layout"></main>
`

async function render(headerShown: boolean) {
	const fixture = await createFixture
		.html(TEMPLATE)
		.component(
			class {
				public headerSlot = resolve(IPageHeaderSlot)
				public headerShown = headerShown
				public showProgress = true
				public readiness = 0.4
			},
		)
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
				}
			}),
			OnboardingProgress,
			SvgIcon,
		)
		.build().started
	await tasksSettled()
	return fixture
}

describe('Discovery progress in the page header', () => {
	it('renders into the header, before the bell and outside the layout', async () => {
		const fixture = await render(true)
		const progress = fixture.appHost.querySelector('onboarding-progress')

		expect(progress?.parentElement?.className).toBe('page-header-trailing')
		const header = fixture.appHost.querySelector('header')
		const order = [
			...(header?.querySelectorAll('h1, onboarding-progress, .bell') ?? []),
		]
		expect(order.map((el) => el.localName)).toEqual([
			'h1',
			'onboarding-progress',
			'button',
		])
		expect(
			fixture.appHost.querySelector('.discovery-layout onboarding-progress'),
		).toBeNull()
	})

	it('waits for a header that renders after the route, never falling back to the body', async () => {
		const fixture = await render(false)
		expect(document.body.querySelector('onboarding-progress')).toBeNull()

		fixture.component.headerShown = true
		await tasksSettled()

		const progress = fixture.appHost.querySelector('onboarding-progress')
		expect(progress?.parentElement?.className).toBe('page-header-trailing')

		// The header goes (a header-less route): the progress goes with it.
		fixture.component.headerShown = false
		await tasksSettled()
		expect(document.body.querySelector('onboarding-progress')).toBeNull()
	})
})
