import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { bindable, CustomElement, Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { IAuthService } from '../../services/auth-service'
import {
	SharePreview,
	type SharePreviewContent,
	type SharePreviewImage,
	type SharePreviewRequest,
} from './share-preview'

/**
 * The sheet that shows a fan the images they are about to post. The images
 * here are plain stand-ins: what the real ones look like is in
 * `My Artists/Tier Image` and `Timetable/Live Lineup Images`.
 */
const meta: Meta = {
	title: 'Components/SharePreview',
	globals: { viewport: { value: 'mobile2' } },
}

export default meta
type Story = StoryObj

function standIn(id: string, name: string, hue: number): SharePreviewImage {
	return {
		id,
		name,
		alt: name,
		fileName: `${id}.png`,
		draw: async () => {
			const canvas = document.createElement('canvas')
			canvas.width = 1080
			canvas.height = 1350
			const ctx = canvas.getContext('2d')
			if (!ctx) throw new Error('2d canvas unavailable')
			ctx.fillStyle = `hsl(${hue} 70% 30%)`
			ctx.fillRect(0, 0, 1080, 1350)
			return await new Promise<Blob>((resolve, reject) =>
				canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob')))),
			)
		},
	}
}

const TIER: SharePreviewContent = {
	images: [standIn('tier', 'Tier 表', 300)],
	itemCount: 8,
}
const LINEUP: SharePreviewContent = {
	images: [
		standIn('poster', 'ポスター', 330),
		standIn('timetable', 'タイムテーブル', 260),
	],
	itemCount: 9,
}

/** Hosts the preview and opens it with `request`, as a screen does. */
class Opener {
	@bindable public request!: SharePreviewRequest
	public preview!: SharePreview

	public attached(): void {
		this.preview.open(this.request)
	}
}
const OpenerElement = CustomElement.define(
	{
		name: 'share-preview-opener',
		template: '<share-preview component.ref="preview"></share-preview>',
		bindables: ['request'],
		dependencies: [SharePreview],
	},
	Opener,
)

function story(
	heading: string,
	load: () => Promise<SharePreviewContent>,
): Story['render'] {
	return () =>
		defineAureliaStory({
			template:
				'<share-preview-opener request.bind="request"></share-preview-opener>',
			props: {
				request: {
					kind: 'timetable',
					screen: 'timetable',
					heading,
					hashtag: '#2027年参戦予定',
					address: 'https://liverty-music.app/welcome',
					load,
					report: () => {},
				} satisfies SharePreviewRequest,
			},
			register: [OpenerElement],
			items: [
				Registration.instance(IAuthService, { isAuthenticated: true }),
				Registration.instance(IAnalyticsService, { capture: () => {} }),
				Registration.instance(IShareDevice, {
					navigator: { canShare: () => true, share: async () => {} },
					download: () => {},
				}),
			],
		})
}

const shareButton = (root: HTMLElement) =>
	root.querySelector<HTMLButtonElement>('[data-testid="share-preview-share"]')

async function shown(root: HTMLElement, images: number): Promise<void> {
	await waitFor(async () => {
		const drawn = [...root.querySelectorAll('img')]
		await expect(drawn).toHaveLength(images)
		await expect(drawn.every((img) => img.naturalWidth === 1080)).toBe(true)
	})
}

export const OneImage: Story = {
	render: story('Tier 表をシェア', async () => TIER),
	play: async ({ canvasElement }) => {
		await shown(canvasElement, 1)
		await expect(
			canvasElement.querySelector('input[type="checkbox"]'),
		).toBeNull()
		await expect(shareButton(canvasElement)).toBeEnabled()
		await expect(shareButton(canvasElement)).toHaveTextContent('Share')
	},
}

export const TwoImages: Story = {
	render: story('参戦予定をシェア', async () => LINEUP),
	play: async ({ canvasElement }) => {
		await shown(canvasElement, 2)
		const [, second] = canvasElement.querySelectorAll<HTMLInputElement>(
			'input[type="checkbox"]',
		)
		await userEvent.click(second)
		await expect(shareButton(canvasElement)).toHaveTextContent('Share 2 images')
	},
}

export const NoneSelected: Story = {
	render: story('参戦予定をシェア', async () => LINEUP),
	play: async ({ canvasElement }) => {
		await shown(canvasElement, 2)
		const first = canvasElement.querySelector<HTMLInputElement>(
			'input[type="checkbox"]',
		)
		if (!first) throw new Error('no checkbox')
		await userEvent.click(first)
		await expect(shareButton(canvasElement)).toBeDisabled()
	},
}

export const Drawing: Story = {
	render: story('参戦予定をシェア', async () => ({
		...LINEUP,
		images: LINEUP.images.map((image) => ({
			...image,
			draw: () => new Promise<Blob>(() => {}),
		})),
	})),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(shareButton(canvasElement)).toBeDisabled())
		await expect(
			canvasElement.querySelectorAll('.share-preview-frame'),
		).toHaveLength(2)
	},
}

export const Failed: Story = {
	render: story('参戦予定をシェア', async () => {
		throw new Error('cannot be read')
	}),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(canvasElement).toHaveTextContent('画像を作れませんでした'),
		)
		await expect(shareButton(canvasElement)).toBeDisabled()
	},
}

export const Empty: Story = {
	render: story('参戦予定をシェア', async () => ({
		images: [],
		itemCount: 0,
		emptyMessage:
			'2027年に行きたいライブを開いて、チケット販売の通知を受け取ろう。ここに並びます',
	})),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(canvasElement).toHaveTextContent('チケット販売の通知'),
		)
		await expect(shareButton(canvasElement)).toBeNull()
	},
}

/** Lets a story decide when what to show has been read. */
let readNothing: () => void = () => {}

/**
 * A fan with nothing to share: while it is read, the sheet is no taller than
 * what it then says, so it never rises and drops back.
 */
export const NothingToShowNeverDrops: Story = {
	render: story(
		'参戦予定をシェア',
		() =>
			new Promise((resolve) => {
				readNothing = () =>
					resolve({
						images: [],
						itemCount: 0,
						emptyMessage:
							'2027年に行きたいライブを開いて、チケット販売の通知を受け取ろう。ここに並びます',
					})
			}),
	),
	play: async ({ canvasElement }) => {
		const height = () =>
			canvasElement.querySelector<HTMLElement>('.sheet-body')?.offsetHeight ?? 0
		await waitFor(() =>
			expect(
				canvasElement.querySelector('[data-testid="share-preview"]'),
			).toHaveAttribute('data-state', 'loading'),
		)
		const reading = height()
		readNothing()
		await waitFor(() =>
			expect(canvasElement).toHaveTextContent('チケット販売の通知'),
		)
		await expect(height()).toBeGreaterThanOrEqual(reading)
	},
}

/** The narrowest phone: both images and the button stay on the screen. */
export const TwoImagesNarrow: Story = {
	...TwoImages,
	globals: { viewport: { value: 'mobile1' } },
}
