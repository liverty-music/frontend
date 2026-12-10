import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { bindable, CustomElement } from 'aurelia'
import { expect, waitFor } from 'storybook/test'
import { renderTimetableImage, type TimetableImage } from './timetable-image'

/**
 * The picture the timetable's share action hands over, as the browser draws
 * it: 1080 pixels wide, shown here fitted to the screen as a chat app shows it.
 */
const meta: Meta = {
	title: 'Timetable/Share Image',
}

export default meta
type Story = StoryObj

const SIX: TimetableImage = {
	heading: 'このライブ、一緒に行かない？',
	address: 'liverty-music.app/welcome',
	concerts: [
		{
			date: '7/15(水)',
			artists: 'YOASOBI / Vaundy',
			venue: 'Zepp DiverCity',
			hue: 350,
		},
		{ date: '7/20(月)', artists: 'Vaundy', venue: '日本武道館', hue: 255 },
		{
			date: '8/1(土)',
			artists: 'ずっと真夜中でいいのに。',
			venue: 'さいたまスーパーアリーナ',
			hue: 140,
		},
		{
			date: '8/12(水)',
			artists: 'THE ORAL CIGARETTES with Special Guest Orchestra',
			venue: '大阪城ホール',
			hue: 60,
		},
		{ date: '9/5(土)', artists: 'Ado', venue: 'Zepp Haneda (TOKYO)', hue: 195 },
		{ date: '9/23(水)', artists: 'RADWIMPS', venue: '横浜アリーナ', hue: 25 },
	],
}

/** Draws `image` once attached and shows it. */
class SharedImage {
	@bindable public image!: TimetableImage
	public src = ''

	public async attached(): Promise<void> {
		this.src = URL.createObjectURL(await renderTimetableImage(this.image))
	}
}
const Preview = CustomElement.define(
	{
		name: 'shared-image-preview',
		template:
			'<img src.bind="src" alt="Timetable share image" style="display: block; inline-size: 100%; max-inline-size: 420px">',
		bindables: ['image'],
	},
	SharedImage,
)

function story(image: TimetableImage): Story['render'] {
	return () =>
		defineAureliaStory({
			template:
				'<shared-image-preview image.bind="image"></shared-image-preview>',
			props: { image },
			register: [Preview],
		})
}

/** The image was drawn: 1080 wide and taller the more concerts it holds. */
async function drawn(canvasElement: HTMLElement): Promise<HTMLImageElement> {
	return await waitFor(
		() => {
			const img = canvasElement.querySelector('img')
			if (!img?.naturalWidth) throw new Error('not drawn yet')
			return img
		},
		{ timeout: 10_000 },
	)
}

export const SixConcerts: Story = {
	render: story(SIX),
	play: async ({ canvasElement }) => {
		const img = await drawn(canvasElement)
		await expect(img.naturalWidth).toBe(1080)
		await expect(img.naturalHeight).toBeGreaterThan(1080)
	},
}

export const OneConcert: Story = {
	render: story({ ...SIX, concerts: SIX.concerts.slice(0, 1) }),
	play: async ({ canvasElement }) => {
		const img = await drawn(canvasElement)
		await expect(img.naturalWidth).toBe(1080)
		await expect(img.naturalHeight).toBeLessThan(1080)
	},
}

export const NarrowViewport: Story = {
	...SixConcerts,
	globals: { viewport: { value: 'mobile1' } },
}
