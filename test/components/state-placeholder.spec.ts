import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { describe, expect, it } from 'vitest'

import { StatePlaceholder } from '../../src/components/state-placeholder/state-placeholder'
import ja from '../../src/locales/ja/translation.json'

describe('StatePlaceholder', () => {
	const announcedBy = async (template: string) => {
		const fixture = await createFixture
			.html(template)
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng: 'ja',
						resources: { ja: { translation: ja } },
					}
				}),
				StatePlaceholder,
			)
			.build().started
		await tasksSettled()
		const text =
			fixture.appHost.querySelector('[aria-busy="true"]')?.textContent
		await fixture.stop(true)
		return text?.trim()
	}

	// @spec components/infrastructure/fan/web/global/i18n "Loading placeholder"
	it('is read in the language shown when no label is given', async () => {
		expect(
			await announcedBy(
				'<state-placeholder loading.bind="true"></state-placeholder>',
			),
		).toBe('読み込み中')
	})

	it('is read as the label the screen gives', async () => {
		expect(
			await announcedBy(
				'<state-placeholder loading.bind="true" label="チケットを読み込んでいます"></state-placeholder>',
			),
		).toBe('チケットを読み込んでいます')
	})
})
