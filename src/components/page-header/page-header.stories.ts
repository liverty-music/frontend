import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, within } from 'storybook/test'

import { resolveColor } from '../../../.storybook/contrast'
import { expectScreenshot } from '../../../.storybook/screenshot'
import { typefaceOf } from '../../../.storybook/typeface'
import { PageHeader } from './page-header'

const meta = {
	title: 'Components/PageHeader',
	component: PageHeader,
	argTypes: {
		titleKey: {
			control: 'text',
			description: 'i18n key resolved into the H1 via the `t` binding.',
		},
	},
	args: { titleKey: 'entity.artist.label' },
} satisfies Meta<typeof PageHeader>

export default meta
type Story = StoryObj<typeof meta>

// Title only — the H1 resolves the i18n key.
export const Default = {
	tags: ['latin-metrics'],
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const h1 = canvas.getByRole('heading', { level: 1 })
		await expect(h1).toBeInTheDocument()

		// @spec components/infrastructure/fan/web/global/page-header "Visual consistency across routes"
		// Every route renders this one component, so each shares what it sets:
		// the headline-small title, 8 px block padding in a 64 px bar, the
		// outline-variant line inside it and the surface-container background
		// (with its brand tint).
		const header = canvasElement.querySelector(
			'page-header header',
		) as HTMLElement
		const head = getComputedStyle(h1)
		await expect([head.fontSize, head.lineHeight, head.fontWeight]).toEqual([
			'24px',
			'32px',
			'400',
		])
		await expect(typefaceOf(h1)).toBe('Noto Sans JP')
		const box = getComputedStyle(header)
		await expect([
			box.paddingBlockStart,
			box.paddingBlockEnd,
			box.paddingInlineStart,
			box.paddingInlineEnd,
		]).toEqual(['8px', '8px', '12px', '12px'])
		// @spec components/infrastructure/fan/web/global/page-header "Header height"
		await expect(header.getBoundingClientRect().height).toBe(64)
		await expect(box.borderBottomWidth).toBe('0px')
		const line = getComputedStyle(header, '::after')
		await expect(line.height).toBe('1px')
		await expect(line.backgroundColor).toBe(
			resolveColor(header, 'var(--md-sys-color-outline-variant)'),
		)
		await expect(box.backgroundImage).toContain(
			resolveColor(header, 'var(--md-sys-color-surface-container)'),
		)
		// Component-level visual regression against a committed baseline (D4/OQ2).
		await expectScreenshot(canvasElement, 'page-header-default')
	},
} satisfies Story

// A different key demonstrates the binding is data-driven.
export const ConcertsTitle = {
	args: { titleKey: 'entity.concert.label' },
} satisfies Story

// With projected trailing content (e.g. a filter control) alongside the title.
export const WithSlottedAction = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<page-header title-key.bind="titleKey">
					<button type="button">Filter</button>
				</page-header>
			`,
			props: args,
			register: [PageHeader],
		}),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(
			canvas.getByRole('button', { name: 'Filter' }),
		).toBeInTheDocument()
		// @spec components/infrastructure/fan/web/global/page-header "Header height"
		// A 48 px control in the header (the bell is one) leaves it 64 px tall.
		const header = canvasElement.querySelector('page-header header')
		await expect(header?.getBoundingClientRect().height).toBe(64)
	},
} satisfies Story

// No title yet: the shell shows the header as soon as the next screen starts
// loading, before that screen's title is known. The empty H1 stays one line
// tall, so the header keeps a titled header's height and the screen under it
// is laid out once.
export const NoTitleYet = {
	args: { titleKey: '' },
	parameters: {
		a11y: {
			config: {
				// The empty H1 is the state under test: in the app it lasts only
				// until the screen's title arrives.
				rules: [{ id: 'empty-heading', enabled: false }],
			},
		},
	},
	play: async ({ canvasElement }) => {
		const h1 = canvasElement.querySelector('page-header h1') as HTMLElement
		await expect(h1.textContent).toBe('')
		await expect(`${h1.getBoundingClientRect().height}px`).toBe(
			getComputedStyle(h1).lineHeight,
		)
	},
} satisfies Story

/** More contrast (run in `storybook-more-contrast`): the line turns opaque. */
export const HigherContrast = {
	tags: ['more-contrast'],
	play: async ({ canvasElement }) => {
		const header = canvasElement.querySelector(
			'page-header header',
		) as HTMLElement
		const more = matchMedia('(prefers-contrast: more)').matches
		// @spec components/infrastructure/fan/web/global/page-header "Higher contrast"
		await expect(getComputedStyle(header, '::after').backgroundColor).toBe(
			resolveColor(
				header,
				more ? 'oklch(72% 0.02 275deg)' : 'var(--md-sys-color-outline-variant)',
			),
		)
		await expect(
			resolveColor(header, 'var(--md-sys-color-outline-variant)') ===
				resolveColor(header, 'oklch(72% 0.02 275deg)'),
		).toBe(more)
	},
} satisfies Story
