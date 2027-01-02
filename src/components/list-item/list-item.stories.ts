import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, within } from 'storybook/test'

import { expectScreenshot } from '../../../.storybook/screenshot'
import { atRest, inSettingsCard } from '../settings-list/settings-card-frame'
import { ListItem } from './list-item'

type Args = Partial<ListItem> & {
	/** The parent hears the row's tap. */
	tapped?: () => void
}

const meta = {
	title: 'Components/ListItem',
	component: ListItem,
	argTypes: {
		icon: {
			control: 'text',
			description: '`svg-icon` name of the leading icon; empty for none.',
		},
		label: { control: 'text' },
		supporting: {
			control: 'text',
			description:
				'A second line below the label: a description or the current state of a setting; empty for one line.',
		},
		caret: { control: 'boolean' },
		href: {
			control: 'text',
			description: 'With an address, the row is a link.',
		},
	},
	args: {
		icon: 'globe',
		label: '言語',
		supporting: '日本語',
		caret: true,
		href: '',
	},
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>

const ROW =
	'<list-item icon.bind="icon" label.bind="label" supporting.bind="supporting" caret.bind="caret" href.bind="href" click.trigger="tapped()"></list-item>'

/** The row in a Settings card at a phone's content width (343 px). */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: inSettingsCard(ROW),
		props: args,
		register: [ListItem],
	})

const px = (value: string) => Number.parseFloat(value)

/** A selector row: icon, label, current state and caret; a tap reaches the parent. */
export const WithState = {
	tags: ['japanese'],
	args: { tapped: fn() },
	render,
	play: async ({ canvasElement, args }) => {
		const row = within(canvasElement).getByRole('button', {
			name: /言語\s*日本語/,
		})
		const box = row.getBoundingClientRect()
		const style = getComputedStyle(row)
		await expect(box.height).toBeGreaterThanOrEqual(56)
		await expect(style.paddingInlineStart).toBe('16px')
		await expect(style.paddingInlineEnd).toBe('16px')
		const icon = row.querySelector('.list-item-icon') as HTMLElement
		// @spec components/infrastructure/fan/web/global/design-tokens "An icon standing on its own"
		await expect(icon.getBoundingClientRect().width).toBe(24)
		await expect(
			getComputedStyle(row.querySelector('.list-item-label') as Element)
				.fontSize,
		).toBe('16px')
		// @spec components/infrastructure/fan/web/global/ui-primitives "A setting's current state"
		const state = row.querySelector('.list-item-supporting') as HTMLElement
		const label = row.querySelector('.list-item-label') as HTMLElement
		await expect(getComputedStyle(state).fontSize).toBe('14px')
		await expect(state.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			label.getBoundingClientRect().bottom - 1,
		)
		await expect(state.getBoundingClientRect().left).toBeCloseTo(
			label.getBoundingClientRect().left,
			0,
		)
		await userEvent.click(row)
		await expect(args.tapped).toHaveBeenCalledOnce()
		await atRest(userEvent, canvasElement)
		await expectScreenshot(canvasElement, 'list-item-with-state')
	},
} satisfies Story

/** A legal-page row: no icon, no state, a caret only. */
export const CaretOnly = {
	args: { icon: '', label: '利用規約', supporting: '' },
	render,
	play: async ({ canvasElement }) => {
		await expect(canvasElement.querySelector('.list-item-icon')).toBeNull()
		await expect(
			canvasElement.querySelector('.list-item-supporting'),
		).toBeNull()
		// The leading place stays, so the label lines up with the icon rows'.
		const row = canvasElement.querySelector('.list-item') as HTMLElement
		await expect(
			(
				canvasElement.querySelector('.list-item-label') as HTMLElement
			).getBoundingClientRect().left - row.getBoundingClientRect().left,
		).toBe(16 + 24 + 12)
		await expectScreenshot(canvasElement, 'list-item-caret-only')
	},
} satisfies Story

/** The version row: a state and no caret. */
export const StateOnly = {
	args: { icon: '', label: 'バージョン', supporting: 'v1.128.1', caret: false },
	render,
	play: async ({ canvasElement }) => {
		await expect(canvasElement.querySelector('.list-item-caret')).toBeNull()
		await expectScreenshot(canvasElement, 'list-item-state-only')
	},
} satisfies Story

/** The contact row: a link, not a button. */
export const Link = {
	args: {
		icon: '',
		label: 'お問い合わせ',
		supporting: '',
		href: 'mailto:support@example.com',
	},
	render,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const link = canvas.getByRole('link', { name: 'お問い合わせ' })
		await expect(link).toHaveAttribute('href', 'mailto:support@example.com')
		await expect(canvas.queryByRole('button')).toBeNull()
	},
} satisfies Story

const part = (canvasElement: HTMLElement, name: string) =>
	canvasElement.querySelector(`.list-item${name}`) as HTMLElement

/** The text of `el` is all on screen: nothing clipped sideways or below. */
const expectWhole = async (el: HTMLElement) => {
	await expect(getComputedStyle(el).textOverflow).toBe('clip')
	await expect(getComputedStyle(el).whiteSpace).not.toBe('nowrap')
	await expect(el.scrollWidth).toBeLessThanOrEqual(
		Math.ceil(el.getBoundingClientRect().width),
	)
}

/** A state too long for one line wraps and is shown whole under the label. */
export const LongValue = {
	tags: ['latin-metrics'],
	args: {
		icon: 'map-pin',
		label: 'エリア',
		supporting: '北海道札幌市中央区北一条西二丁目 札幌市役所前のあたり',
	},
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Long value"
		const label = part(canvasElement, '-label')
		const value = part(canvasElement, '-supporting')
		const row = canvasElement.querySelector('.list-item') as HTMLElement
		await expect(value.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			label.getBoundingClientRect().bottom - 1,
		)
		await expect(value.getBoundingClientRect().left).toBeCloseTo(
			label.getBoundingClientRect().left,
			0,
		)
		await expectWhole(value)
		await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
		await expectScreenshot(canvasElement, 'list-item-long-value')
	},
} satisfies Story

/** A label longer than the row wraps; the state is still shown whole. */
export const LongLabel = {
	args: {
		icon: 'ticket',
		label: 'ウォルフガング・アマデウス・モーツァルト・フォン・ザルツブルク',
		supporting: '090-1234-5678',
	},
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Long label"
		const label = part(canvasElement, '-label')
		const value = part(canvasElement, '-supporting')
		const row = canvasElement.querySelector('.list-item') as HTMLElement
		await expect(label.getBoundingClientRect().height).toBeGreaterThan(24)
		await expectWhole(value)
		// One line: the state is as tall as one line of its own type, not
		// wrapped or cut.
		await expect(value.getBoundingClientRect().height).toBe(
			Number.parseFloat(getComputedStyle(value).lineHeight),
		)
		await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
	},
} satisfies Story

/** A row with a line of supporting text grows and stays one target. */
export const TwoLines = {
	tags: ['japanese'],
	args: {
		icon: 'chart',
		label: '利用状況の送信',
		supporting: 'どの画面がよく使われているかを匿名で送ります',
	},
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Row with two lines"
		const canvas = within(canvasElement)
		const row = canvas.getByRole('button', { name: /利用状況の送信/ })
		const supporting = row.querySelector('.list-item-supporting') as HTMLElement
		await expect(getComputedStyle(supporting).fontSize).toBe('14px')
		await expect(row.getBoundingClientRect().height).toBeGreaterThan(56)
		await expect(canvas.getAllByRole('button')).toHaveLength(1)
		const rowBox = row.getBoundingClientRect()
		const textBox = supporting.getBoundingClientRect()
		await expect(textBox.bottom).toBeLessThanOrEqual(rowBox.bottom)
		await expectScreenshot(canvasElement, 'list-item-two-lines')
	},
} satisfies Story

/**
 * A row whose supporting line is cut to one line with an ellipsis, as the
 * namesake rows of Discovery's sheet show it at a phone's width.
 */
export const SupportingOneLine = {
	globals: { viewport: { value: 'mobile1' } },
	args: {
		icon: '',
		label: 'リサ',
		supporting:
			'タイ出身の韓国の歌手、ラッパー、ダンサー、ファッションモデル、BLACKPINKのメンバー ・ 韓国',
		caret: false,
	},
	render: (args) =>
		defineAureliaStory({
			template:
				'<list-item label.bind="label" supporting.bind="supporting" supporting-one-line.bind="true" click.trigger="tapped()"></list-item>',
			props: args,
			register: [ListItem],
		}),
	play: async ({ canvasElement }) => {
		const row = within(canvasElement).getByRole('button', { name: /リサ/ })
		const supporting = row.querySelector('.list-item-supporting') as HTMLElement
		await expect(getComputedStyle(supporting).textOverflow).toBe('ellipsis')
		await expect(getComputedStyle(supporting).whiteSpace).toBe('nowrap')
		await expect(supporting.scrollWidth).toBeGreaterThan(supporting.clientWidth)
		await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
	},
} satisfies Story

/**
 * A Settings row and an the Concerts view filter row: the same list item in a
 * Settings card and in a plain list on a sheet's surface.
 */
export const SettingsRowMatchesFilterRow = {
	render: () =>
		defineAureliaStory({
			template: `
				${inSettingsCard('<list-item icon="globe" label="言語" supporting="日本語" caret.bind="true" data-row="settings"></list-item>')}
				<ul role="list" style="inline-size: 375px; background: var(--md-sys-color-surface-container)">
					<li><list-item icon="map-pin" label="エリア" supporting="福岡県" caret.bind="true" data-row="filter"></list-item></li>
				</ul>
			`,
			register: [ListItem],
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Settings row and filter row match"
		const row = (name: string) =>
			canvasElement.querySelector(
				`list-item[data-row="${name}"] .list-item`,
			) as HTMLElement
		const [settings, filter] = [row('settings'), row('filter')]
		await expect(settings.getBoundingClientRect().height).toBe(
			filter.getBoundingClientRect().height,
		)
		for (const side of ['paddingInlineStart', 'paddingInlineEnd'] as const) {
			await expect(px(getComputedStyle(settings)[side])).toBe(
				px(getComputedStyle(filter)[side]),
			)
		}
		for (const part of ['.list-item-label', '.list-item-supporting']) {
			const a = getComputedStyle(settings.querySelector(part) as Element)
			const b = getComputedStyle(filter.querySelector(part) as Element)
			await expect(a.font).toBe(b.font)
			await expect(a.color).toBe(b.color)
		}
	},
} satisfies Story

/** A row that spans its container: its focus ring is drawn inside it. */
export const KeyboardFocus = {
	render: () =>
		defineAureliaStory({
			template: `
				<ul role="list" style="inline-size: 343px">
					<li><list-item icon="globe" label="言語" supporting="日本語" caret.bind="true"></list-item></li>
				</ul>
			`,
			register: [ListItem],
		}),
	play: async ({ canvasElement }) => {
		const row = canvasElement.querySelector<HTMLElement>('.list-item')
		const list = row?.closest<HTMLElement>('ul')
		if (!row || !list) throw new Error('no row in a list')

		// @spec components/infrastructure/fan/web/global/design-tokens "Focus on a list row"
		const [r, c] = [row, list].map((el) => el.getBoundingClientRect())
		await expect([r.left, r.right]).toEqual([c.left, c.right])
		await userEvent.tab()
		await expect(document.activeElement).toBe(row)
		const style = getComputedStyle(row)
		await expect(style.outlineStyle).toBe('solid')
		await expect(style.outlineWidth).toBe('3px')
		await expect(style.outlineOffset).toBe('-3px')
	},
} satisfies Story
