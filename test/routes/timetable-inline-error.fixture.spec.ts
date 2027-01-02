import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { PageError } from '../../src/components/page-error/page-error'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { FailureCause } from '../../src/failure/failure-cause'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import timetableRaw from '../../src/routes/timetable/timetable-route.html?raw'
import { IAuthService } from '../../src/services/auth-service'
import { hostContent } from '../helpers/host-content'
import { createMockAuth } from '../helpers/mock-auth'

const timetableTemplate = hostContent(timetableRaw)

/**
 * The timetable's own error block for the timetable, taken from its template
 * so the binding under test is the one that ships. The rest of the timetable
 * (highway, sheets, prompts) is not needed to show the error.
 */
function timetableErrorBlock(): string {
	const block = timetableTemplate.match(
		/<page-error\s[^>]*if\.bind="loadError [\s\S]*?<\/page-error>/,
	)?.[0]
	if (!block) throw new Error('timetable page-error not found')
	return block
}

async function render(loadError: FailureCause, lng: 'ja' | 'en' = 'ja') {
	const loadData = vi.fn()
	const fixture = await createFixture
		.html(timetableErrorBlock())
		.component(
			class {
				public readonly userStore = { accountFailed: false }
				public loadError = loadError
				public loadData = loadData
			},
		)
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng,
					fallbackLng: 'ja',
					resources: { ja: { translation: ja }, en: { translation: en } },
				}
			}),
			Registration.instance(
				IAuthService,
				createMockAuth({ isAuthenticated: true }),
			),
			PageError,
			BusyOnClickCustomAttribute,
		)
		.build().started
	await tasksSettled()
	return { fixture, loadData }
}

describe('timetable inline error', () => {
	// @spec components/infrastructure/fan/web/global/error-messages "Timetable fails to load"
	// @spec components/infrastructure/fan/web/route/timetable "The first load fails"
	it('says why in the words of the catalog, with a button that reads again', async () => {
		const { fixture, loadData } = await render('service')
		const host = fixture.appHost

		expect(host.querySelector('page-error h2')?.textContent).toBe(
			ja.failure.service.title,
		)
		expect(host.querySelector('page-error p')?.textContent).toBe(
			ja.failure.service.body,
		)
		const retry = host.querySelector('button')
		expect(retry?.textContent).toBe('もう一度試す')

		retry?.click()
		expect(loadData).toHaveBeenCalledOnce()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/ui-primitives "It fails again"
	it('counts a retry that rejects as one that failed', async () => {
		const { fixture, loadData } = await render('service')
		loadData.mockRejectedValue(new Error('down'))

		fixture.appHost.querySelector('button')?.click()

		await vi.waitFor(() =>
			expect(
				fixture.appHost.querySelector('[role="status"]')?.textContent,
			).toMatch(/^\d\d:\d\d に試しました/),
		)
		await fixture.stop(true)
	})

	it('labels the retry button in English for a fan using English', async () => {
		const { fixture } = await render('noAnswer', 'en')

		expect(fixture.appHost.querySelector('page-error h2')?.textContent).toBe(
			en.failure.noAnswer.title,
		)
		expect(fixture.appHost.querySelector('button')?.textContent).toBe(
			'Try again',
		)
		await fixture.stop(true)
	})
})
