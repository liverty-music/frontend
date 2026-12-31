import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor } from 'storybook/test'

import { VerificationMark } from './verification-mark'

const meta = {
	title: 'Components/VerificationMark',
	component: VerificationMark,
	argTypes: { verified: { control: 'boolean' } },
} satisfies Meta<typeof VerificationMark>

export default meta
type Story = StoryObj<typeof meta>

function story(verified: boolean) {
	return defineAureliaStory({
		template:
			'<verification-mark verified.bind="verified"></verification-mark>',
		props: { verified },
		register: [VerificationMark],
	})
}

const mark = (canvasElement: HTMLElement) =>
	canvasElement.querySelector('.verification-mark') as SVGSVGElement
const shape = (canvasElement: HTMLElement) =>
	canvasElement.querySelector('.verification-mark-shape') as SVGPathElement

/** While the code is checked the shape keeps morphing, or stands still with reduced motion. */
export const Checking = {
	tags: ['reduced-motion'],
	render: () => story(false),
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(shape(canvasElement)).toHaveAttribute('d'))
		const first = shape(canvasElement).getAttribute('d')
		await expect(
			canvasElement.querySelector('.verification-mark-check'),
		).toBeNull()

		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			await expect(shape(canvasElement)).toHaveAttribute('d', first)
			await expect(shape(canvasElement)).toHaveAttribute(
				'transform',
				'rotate(0.00)',
			)
		} else {
			await waitFor(() =>
				expect(shape(canvasElement).getAttribute('d')).not.toBe(first),
			)
		}
	},
} satisfies Story

/**
 * The shape comes to rest as the cookie, with the check.
 * @spec components/infrastructure/fan/web/global/email-verification-sheet "Reduced motion"
 */
export const Verified = {
	tags: ['reduced-motion'],
	render: () => story(true),
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(mark(canvasElement)).toHaveAttribute('data-settled', 'true'),
		)
		await expect(
			canvasElement.querySelector('.verification-mark-check'),
		).not.toBeNull()
		const burst = canvasElement.querySelector(
			'.verification-mark-burst',
		) as SVGGElement
		for (const bit of burst.querySelectorAll('path')) {
			await expect(bit).toHaveAttribute('d')
		}
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		await expect(getComputedStyle(burst).display === 'none').toBe(reduced)
		// Reduced, the mark only fades in: nothing grows and nothing is drawn.
		const animationOf = (selector: string) =>
			getComputedStyle(canvasElement.querySelector(selector) as Element)
				.animationName
		await expect(animationOf('.verification-mark-hero')).toBe(
			reduced ? 'mark-fade-in' : 'mark-grow',
		)
		await expect(animationOf('.verification-mark-check')).toBe(
			reduced ? 'none' : 'mark-draw',
		)
	},
} satisfies Story
