import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { INode, Registration } from 'aurelia'
import { beforeEach, describe, expect, it } from 'vitest'

import { StatePlaceholder } from '../../src/components/state-placeholder/state-placeholder'
import ja from '../../src/locales/ja/translation.json'
import { createTestContainer } from '../helpers/create-container'

describe('StatePlaceholder', () => {
	let sut: StatePlaceholder

	function create(
		icon = '',
		title = '',
		description = '',
		ctaLabel = '',
	): StatePlaceholder {
		const hostElement = document.createElement('state-placeholder')
		const container = createTestContainer(
			Registration.instance(INode, hostElement),
		)
		container.register(StatePlaceholder)
		const instance = container.get(StatePlaceholder)
		instance.icon = icon
		instance.title = title
		instance.description = description
		instance.ctaLabel = ctaLabel
		return instance
	}

	beforeEach(() => {
		sut = create()
	})

	it('should have empty defaults', () => {
		expect(sut.icon).toBe('')
		expect(sut.title).toBe('')
		expect(sut.description).toBe('')
		expect(sut.ctaLabel).toBe('')
	})

	it('should accept bindable props', () => {
		sut = create('ticket', 'No tickets', 'Your tickets appear here', 'Browse')
		expect(sut.icon).toBe('ticket')
		expect(sut.title).toBe('No tickets')
		expect(sut.description).toBe('Your tickets appear here')
		expect(sut.ctaLabel).toBe('Browse')
	})
})

describe('StatePlaceholder (rendered)', () => {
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
