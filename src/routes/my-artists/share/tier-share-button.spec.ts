import { I18N, I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import {
	CustomElement,
	DI,
	IEventAggregator,
	ILogger,
	INode,
	Registration,
} from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestContainer } from '../../../../test/helpers/create-container'
import { createMockAnalytics } from '../../../../test/helpers/mock-analytics'
import { createMockI18n } from '../../../../test/helpers/mock-i18n'
import { BusyOnClickCustomAttribute } from '../../../custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../../lib/analytics/analytics-service'
import { IShareDevice } from '../../../lib/share/share-device'
import ja from '../../../locales/ja/translation.json'
import { QuestStore } from '../../../services/quest-store'
import { IUserStore } from '../../../services/user-store'
import type { MyArtist } from '../my-artists-route'
import { TierShareButton, type TierSharedDetail } from './tier-share-button'

const SPEC = 'components/infrastructure/fan/web/route/my-artists'

const render = vi.hoisted(() => vi.fn())
vi.mock('./tier-image', () => ({
	renderTierImage: render,
	TIER_ARTIST_LIMIT: 30,
	tierArtists: (artists: unknown[]) => artists,
}))

const artist = (name: string, hype: string): MyArtist =>
	({ artist: { id: name, name, mbid: '' }, hype }) as unknown as MyArtist

function button(canShareFiles = true, displayName: string | null = null) {
	const element = document.createElement('div')
	const shared: ShareData[] = []
	const downloaded: File[] = []
	const events: TierSharedDetail[] = []
	element.addEventListener('tier-shared', (e) => {
		events.push((e as CustomEvent<TierSharedDetail>).detail)
	})
	const device = {
		navigator: {
			canShare: () => canShareFiles,
			share: async (data?: ShareData) => {
				shared.push(data as ShareData)
			},
		},
		download: (file: File) => downloaded.push(file),
	}
	const snacks = vi.fn()
	const container = DI.createContainer()
	container.register(
		Registration.instance(INode, element),
		Registration.instance(I18N, createMockI18n()),
		Registration.instance(ILogger, { scopeTo: () => ({ warn: vi.fn() }) }),
		Registration.instance(IEventAggregator, {
			publish: snacks,
			subscribe: vi.fn(),
		}),
		Registration.instance(IUserStore, { currentDisplayName: displayName }),
		Registration.instance(IShareDevice, device),
	)
	const sut = container.invoke(TierShareButton)
	sut.artists = [artist('Vaundy', 'nearby'), artist('sumika', 'home')]
	sut.excludedCount = 1
	return { sut, shared, downloaded, events, snacks, device }
}

/** The sheet draws its content in place and says whether it is open. */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template:
			'<div data-testid="sheet" data-open="${open}"><au-slot></au-slot></div>',
		bindables: ['open', 'heading'],
	},
	class {},
)

/** The button and its sheet as the template renders and binds them. */
async function renderButton(displayName: string | null = null) {
	const shared: ShareData[] = []
	const fixture = await createFixture
		.html('<tier-share-button artists.bind="artists"></tier-share-button>')
		.component(
			class {
				artists = [artist('Vaundy', 'nearby'), artist('sumika', 'home')]
			},
		)
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
					fallbackLng: 'ja',
				}
			}),
			TierShareButton,
			BottomSheetStub,
			BusyOnClickCustomAttribute,
			Registration.instance(IUserStore, { currentDisplayName: displayName }),
			Registration.instance(IAnalyticsService, createMockAnalytics()),
			Registration.instance(IShareDevice, {
				navigator: {
					canShare: () => true,
					share: async (data?: ShareData) => {
						shared.push(data as ShareData)
					},
				},
				download: vi.fn(),
			}),
		)
		.build().started
	const find = <T extends HTMLElement>(testId: string): T =>
		fixture.appHost.querySelector<T>(`[data-testid="${testId}"]`) as T
	// The image is drawn: the share button can be tapped.
	await vi.waitFor(() =>
		expect(find<HTMLButtonElement>('tier-share').disabled).toBe(false),
	)
	return { fixture, shared, find }
}

describe('the tier list share button', () => {
	beforeEach(() => {
		render.mockReset()
		render.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
	})

	it(`@spec ${SPEC} "Share after a move"`, async () => {
		const { sut, shared } = button()
		await sut.draw()

		sut.artists = [artist('Vaundy', 'away'), artist('sumika', 'home')]
		// The change drops the old image before the new one is drawn.
		const drawing = sut.draw()
		expect(sut.canShare).toBe(false)
		await drawing
		await sut.share()

		expect(render.mock.lastCall?.[0].artists[0].hype).toBe('away')
		expect(shared).toHaveLength(1)
		expect(shared[0].files).toHaveLength(1)
	})

	it(`@spec ${SPEC} "Browser that cannot share files"`, async () => {
		const { sut, shared, downloaded, events } = button(false)
		await sut.draw()

		await sut.share()

		expect(shared).toHaveLength(0)
		expect(downloaded.map((f) => f.name)).toEqual(['liverty-tier-list.png'])
		expect(events[0].outcome).toBe('downloaded')
	})

	it(`@spec components/entity/quest "Share pressed and cancelled"`, async () => {
		localStorage.clear()
		const { sut, device } = button()
		device.navigator.share = async () => {
			throw new DOMException('closed', 'AbortError')
		}
		await sut.draw()

		await sut.share()

		expect(
			createTestContainer().invoke(QuestStore).shared.has('share-tier-list'),
		).toBe(true)
	})

	it(`@spec ${SPEC} "The image cannot be made"`, async () => {
		render.mockRejectedValueOnce(new Error('no canvas'))
		const { sut } = button()

		await sut.draw()

		expect(sut.state).toBe('failed')
		expect(sut.canShare).toBe(false)

		await sut.draw()
		expect(sut.canShare).toBe(true)
	})

	it(`@spec ${SPEC} "The tier share is reported"`, async () => {
		const { sut, events } = button()
		await sut.draw()

		await sut.share()

		expect(events).toEqual([
			{
				outcome: 'completed',
				artistCount: 2,
				excludedCount: 1,
				hasDisplayName: false,
			},
		])
	})

	it(`@spec ${SPEC} "The tier share fails"`, async () => {
		const { sut, events, snacks, device } = button()
		device.navigator.share = async () => {
			throw new Error('refused')
		}
		await sut.draw()

		await sut.share()

		expect(events.map((e) => e.outcome)).toEqual(['failed'])
		expect(snacks).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ severity: 'error' }),
		)
	})

	it(`@spec components/infrastructure/fan/web/global/share-preview "Tier list shared with a name"`, async () => {
		const { sut, events } = button(true, 'りん')
		await sut.draw()

		await sut.share()

		expect(events[0].hasDisplayName).toBe(true)
		expect(JSON.stringify(events)).not.toContain('りん')
	})

	it(`@spec ${SPEC} "Guest adds a name before sharing"`, async () => {
		const { sut, shared } = button()
		await sut.draw()

		Object.assign(sut.userStore, { currentDisplayName: 'りん' })
		// The change drops the old image before the new one is drawn.
		const drawing = sut.draw()
		expect(sut.canShare).toBe(false)
		await drawing
		await sut.share()

		expect(render.mock.lastCall?.[0].displayName).toBe('りん')
		expect(shared).toHaveLength(1)
	})

	it(`@spec ${SPEC} "Name already set"`, async () => {
		const { fixture, find } = await renderButton('りん')
		const control = find('tier-display-name')

		expect(render.mock.lastCall?.[0].displayName).toBe('りん')
		expect(control.textContent).toContain('りん')
		expect(control.textContent).not.toContain(ja.myArtists.tier.addName)
		expect(find('sheet').dataset.open).toBe('false')

		control.click()
		await tasksSettled()

		expect(find('sheet').dataset.open).toBe('true')
		expect(find<HTMLInputElement>('display-name-input').value).toBe('りん')
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Sharing without a name"`, async () => {
		const { fixture, shared, find } = await renderButton()

		find('tier-share').click()
		await tasksSettled()

		expect(find('sheet').dataset.open).toBe('false')
		await vi.waitFor(() => expect(shared).toHaveLength(1))
		expect(shared[0].files).toHaveLength(1)
		expect(render.mock.lastCall?.[0].displayName).toBeUndefined()
		await fixture.stop(true)
	})
})
