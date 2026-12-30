import { I18N } from '@aurelia/i18n'
import { DI, IEventAggregator, ILogger, INode, Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMockI18n } from '../../../../test/helpers/mock-i18n'
import { IShareDevice } from '../../../lib/share/share-device'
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
	const container = DI.createContainer()
	container.register(
		Registration.instance(INode, element),
		Registration.instance(I18N, createMockI18n()),
		Registration.instance(ILogger, { scopeTo: () => ({ warn: vi.fn() }) }),
		Registration.instance(IEventAggregator, { publish: vi.fn() }),
		Registration.instance(IUserStore, { currentDisplayName: displayName }),
		Registration.instance(IShareDevice, {
			navigator: {
				canShare: () => canShareFiles,
				share: async (data?: ShareData) => {
					shared.push(data as ShareData)
				},
			},
			download: (file: File) => downloaded.push(file),
		}),
	)
	const sut = container.invoke(TierShareButton)
	sut.artists = [artist('Vaundy', 'nearby'), artist('sumika', 'home')]
	sut.excludedCount = 1
	return { sut, shared, downloaded, events }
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
		const { sut } = button(true, 'りん')

		await sut.draw()

		expect(render.mock.lastCall?.[0].displayName).toBe('りん')
	})

	it(`@spec ${SPEC} "Sharing without a name"`, async () => {
		const { sut, shared } = button()
		await sut.draw()

		await sut.share()

		expect(render.mock.lastCall?.[0].displayName).toBeUndefined()
		expect(shared).toHaveLength(1)
	})
})
