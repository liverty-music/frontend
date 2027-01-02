import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	SharePreview,
	type SharePreviewContent,
	type SharePreviewImage,
	type SharePreviewRequest,
} from '../../src/components/share-preview/share-preview'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IShareDevice } from '../../src/lib/share/share-device'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { IAuthService } from '../../src/services/auth-service'

const SPEC = 'components/infrastructure/fan/web/global/share-preview'

/**
 * Pass-through sheet (jsdom has no Popover API). Like the real one, it renders
 * its content whether or not it is open.
 */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<div><h2>${heading}</h2><au-slot></au-slot></div>',
		bindables: ['open', 'heading'],
	},
	class {},
)
const SvgIconStub = CustomElement.define(
	{ name: 'svg-icon', template: '', bindables: ['name', 'size'] },
	class {},
)

function image(id: string): SharePreviewImage {
	return {
		id,
		name: `name of ${id}`,
		alt: `picture of ${id}`,
		fileName: `${id}.png`,
		draw: vi.fn(async () => new Blob([id], { type: 'image/png' })),
	}
}

function request(
	load: () => Promise<SharePreviewContent>,
): SharePreviewRequest {
	return {
		kind: 'timetable',
		screen: 'timetable',
		heading: 'Share it',
		hashtag: '#tier',
		address: 'https://liverty-music.app/welcome?utm_campaign=tier',
		load,
		report: vi.fn(),
	}
}

const one = () =>
	request(async () => ({ images: [image('tier')], itemCount: 8 }))
const two = () =>
	request(async () => ({
		images: [image('poster'), image('timetable')],
		itemCount: 5,
	}))

async function render() {
	const device = {
		navigator: {
			canShare: vi.fn((_data?: ShareData) => true),
			share: vi.fn(async (_data?: ShareData) => {}),
		},
		download: vi.fn(),
	}
	const analytics = { capture: vi.fn() }
	const fixture = await createFixture(
		'<share-preview component.ref="preview"></share-preview>',
		class {
			public preview!: SharePreview
		},
		[
			Registration.instance(IAuthService, { isAuthenticated: true }),
			Registration.instance(IShareDevice, device),
			Registration.instance(IAnalyticsService, analytics),
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja }, en: { translation: en } },
				}
			}),
			BottomSheetStub,
			SvgIconStub,
			BusyOnClickCustomAttribute,
			SharePreview,
		],
	).started
	const host = fixture.appHost
	const preview = fixture.component.preview
	const settle = async (state: SharePreview['state']) => {
		await vi.waitFor(() => expect(preview.state).toBe(state))
		await tasksSettled()
	}
	return {
		preview,
		device,
		analytics,
		settle,
		images: () => [...host.querySelectorAll('img')],
		busy: () => host.querySelector('[aria-busy="true"]'),
		checks: () => [
			...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
		],
		button: () =>
			host.querySelector<HTMLButtonElement>(
				'[data-testid="share-preview-share"]',
			),
		text: () => host.textContent ?? '',
		alerts: () =>
			[...host.querySelectorAll('[role="alert"]')].map((a) => a.textContent),
		stop: () => fixture.stop(true),
	}
}

let stop: (() => unknown) | undefined
const created: Blob[] = []

beforeEach(() => {
	created.length = 0
	URL.createObjectURL = vi.fn((blob: Blob) => {
		created.push(blob)
		return `blob:${created.length}`
	})
	URL.revokeObjectURL = vi.fn()
})
afterEach(async () => {
	await stop?.()
	stop = undefined
})

async function open(req: SharePreviewRequest) {
	const view = await render()
	stop = view.stop
	view.preview.open(req)
	await view.settle('ready')
	return view
}

async function tick(input: HTMLInputElement) {
	input.click()
	await tasksSettled()
}

describe('share preview', () => {
	it(`@spec ${SPEC} "Look before posting"`, async () => {
		const view = await open(one())
		const shown = view.images()
		expect(shown.map((img) => img.alt)).toEqual(['picture of tier'])

		view.button()?.click()
		await vi.waitFor(() =>
			expect(view.device.navigator.share).toHaveBeenCalledOnce(),
		)

		const data = view.device.navigator.share.mock.calls[0][0]
		// The very file the sheet shows, with the hashtag and the address.
		expect(data?.files).toEqual([created[0]])
		expect(shown[0].getAttribute('src')).toBe('blob:1')
		expect(data?.text).toBe('#tier')
		expect(data?.url).toBe(
			'https://liverty-music.app/welcome?utm_campaign=tier',
		)
	})

	it('shows nothing as loading before it is opened', async () => {
		const view = await render()
		stop = view.stop

		// The sheet's content is in the page while closed: a busy placeholder
		// there would tell the page it is still loading.
		await tasksSettled()
		expect(view.busy()).toBe(null)
	})

	it('shows placeholders with the share button disabled while drawing', async () => {
		const view = await render()
		stop = view.stop
		const endless = () => ({
			...image('poster'),
			draw: () => new Promise<Blob>(() => {}),
		})
		view.preview.open(
			request(async () => ({ images: [endless(), endless()], itemCount: 2 })),
		)
		await vi.waitFor(() => expect(view.preview.placeholders).toBe(2))
		await tasksSettled()

		expect(view.text()).toContain(ja.sharePreview.making)
		expect(view.images()).toHaveLength(0)
		expect(view.button()?.disabled).toBe(true)
		expect(view.device.navigator.share).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Nothing to show yet"`, async () => {
		const view = await render()
		stop = view.stop
		view.preview.open(request(() => new Promise(() => {})))
		await tasksSettled()

		// What to show is not read yet: no image's shape and no share button.
		expect(view.busy()).not.toBe(null)
		expect(view.busy()?.children).toHaveLength(1)
		expect(view.button()).toBe(null)
	})

	it(`@spec ${SPEC} "The image cannot be made"`, async () => {
		const view = await render()
		stop = view.stop
		const broken = image('tier')
		broken.draw = vi
			.fn()
			.mockRejectedValueOnce(new Error('no canvas'))
			.mockResolvedValue(new Blob(['ok']))
		view.preview.open(request(async () => ({ images: [broken], itemCount: 3 })))
		await view.settle('failed')

		expect(view.text()).toContain(ja.sharePreview.failed)
		expect(view.button()?.disabled).toBe(true)

		const retry = [...document.querySelectorAll('button')].find(
			(b) => b.textContent === ja.failure.retry,
		)
		retry?.click()
		await view.settle('ready')
		expect(view.images()).toHaveLength(1)
		// The retry is the same opening: reported once.
		expect(view.analytics.capture).toHaveBeenCalledOnce()
	})

	it(`@spec ${SPEC} "Post both"`, async () => {
		const view = await open(two())
		expect(view.checks().map((c) => c.checked)).toEqual([true, false])
		expect(view.button()?.textContent?.trim()).toBe('Share')

		await tick(view.checks()[1])
		expect(view.button()?.textContent?.trim()).toBe('Share 2 images')
		view.button()?.click()
		await vi.waitFor(() =>
			expect(view.device.navigator.share).toHaveBeenCalledOnce(),
		)

		const files = view.device.navigator.share.mock.calls[0][0]?.files
		expect(files?.map((f) => f.name)).toEqual(['poster.png', 'timetable.png'])
	})

	it(`@spec ${SPEC} "Nothing selected"`, async () => {
		const view = await open(two())
		await tick(view.checks()[0])

		expect(view.button()?.disabled).toBe(true)
	})

	it('offers one image without a choice', async () => {
		const view = await open(one())

		expect(view.checks()).toHaveLength(0)
		expect(view.button()?.textContent?.trim()).toBe('Share')
		expect(view.button()?.disabled).toBe(false)
	})

	it(`@spec ${SPEC} "Cancelled"`, async () => {
		const req = two()
		const view = await open(req)
		await tick(view.checks()[1])
		view.device.navigator.share.mockRejectedValueOnce(
			new DOMException('closed', 'AbortError'),
		)

		view.button()?.click()
		await vi.waitFor(() => expect(req.report).toHaveBeenCalled())
		await tasksSettled()

		expect(req.report).toHaveBeenCalledWith(
			'cancelled',
			['poster', 'timetable'],
			5,
		)
		expect(view.preview.isOpen).toBe(true)
		expect(view.checks().map((c) => c.checked)).toEqual([true, true])
	})

	it(`@spec ${SPEC} "Browser that cannot share files"`, async () => {
		const req = two()
		const view = await open(req)
		await tick(view.checks()[1])
		view.device.navigator.canShare.mockReturnValue(false)

		view.button()?.click()
		await vi.waitFor(() => expect(view.preview.isOpen).toBe(false))

		expect(view.device.download.mock.calls.map(([f]) => f.name)).toEqual([
			'poster.png',
			'timetable.png',
		])
		expect(req.report).toHaveBeenCalledWith(
			'downloaded',
			['poster', 'timetable'],
			5,
		)
	})

	it(`@spec ${SPEC} "Failed live lineup share"`, async () => {
		const req = one()
		const view = await open(req)
		view.device.navigator.share.mockRejectedValueOnce(new Error('refused'))

		await view.preview.share()

		expect(view.preview.isOpen).toBe(true)
		expect(vi.mocked(req.report).mock.calls).toEqual([['failed', ['tier'], 8]])
		// @spec components/infrastructure/fan/web/global/share-preview "The share fails"
		// Said in the preview itself, which publishes no snack at all.
		await tasksSettled()
		expect(view.alerts()).toEqual([
			expect.stringContaining(ja.sharePreview.shareFailed),
		])
	})

	it(`@spec ${SPEC} "Opened and shared"`, async () => {
		const req = one()
		const view = await open(req)
		expect(view.analytics.capture.mock.calls).toEqual([
			[
				'share.preview.opened',
				{ kind: 'timetable', screen: 'timetable', item_count: 8 },
			],
		])

		view.button()?.click()
		await vi.waitFor(() => expect(req.report).toHaveBeenCalled())

		expect(req.report).toHaveBeenCalledWith('completed', ['tier'], 8)
		expect(view.preview.isOpen).toBe(false)
	})

	it('says how to add one, with no share button, when there is nothing', async () => {
		const view = await render()
		stop = view.stop
		view.preview.open(
			request(async () => ({
				images: [],
				itemCount: 0,
				emptyMessage: 'Add a concert first',
			})),
		)
		await view.settle('empty')

		expect(view.text()).toContain('Add a concert first')
		expect(view.button()).toBeNull()
		expect(view.analytics.capture).toHaveBeenCalledWith(
			'share.preview.opened',
			{ kind: 'timetable', screen: 'timetable', item_count: 0 },
		)
	})

	it('drops a drawing that finishes after the preview closed', async () => {
		const view = await render()
		stop = view.stop
		let finish: (c: SharePreviewContent) => void = () => {}
		view.preview.open(
			request(() => new Promise((resolve) => (finish = resolve))),
		)
		view.preview.close()
		finish({ images: [image('tier')], itemCount: 1 })
		await tasksSettled()

		expect(view.preview.images).toHaveLength(0)
		expect(view.analytics.capture).not.toHaveBeenCalled()
	})
})
