import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'
import { resolveColor } from '../../../.storybook/contrast'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { IGuideService } from '../../services/guide-service'
import { PageHelp } from './page-help'

const meta = {
	title: 'Components/PageHelp',
	component: PageHelp,
} satisfies Meta<typeof PageHelp>

export default meta
type Story = StoryObj<typeof meta>

/**
 * The My Artists help sheet, opened from the action menu's help item. Its
 * hype tiers sit on one shared 3-column grid, and the Hype section ends with
 * 「チュートリアル」.
 */
export const MyArtists = {
	// The shared bottom sheet's scroll area is not focusable when its content
	// has no focusable element (the help text has none). That gap belongs to
	// the bottom sheet, not to this grid; it is filed separately.
	parameters: {
		a11y: {
			config: {
				rules: [{ id: 'scrollable-region-focusable', enabled: false }],
			},
		},
	},
	render: () =>
		defineAureliaStory({
			template:
				'<page-help page="my-artists" has-artists.bind="true"></page-help>',
			register: [PageHelp],
			items: [
				Registration.instance(IAuthService, { isAuthenticated: false }),
				Registration.instance(IGuideService, { replay() {} }),
			],
		}),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector('page-help')
		if (!host) throw new Error('no help')
		CustomElement.for<PageHelp>(host).viewModel.open()
		const doc = canvasElement.ownerDocument
		const rows = await waitFor(() => {
			const found = [
				...doc.querySelectorAll<HTMLElement>('.help-hype-grid > li'),
			]
			if (found.length !== 4 || found[0].getBoundingClientRect().width === 0) {
				throw new Error('help sheet not open yet')
			}
			return found
		})
		const edges = (selector: string, side: 'left' | 'right') =>
			new Set(
				rows.map((li) =>
					Math.round(
						(li.querySelector(selector) as HTMLElement).getBoundingClientRect()[
							side
						],
					),
				),
			)

		// @spec components/infrastructure/fan/web/global/page-help "Sheet background, title font, and muted text rendering"
		const sheetBody = doc.querySelector<HTMLElement>('bottom-sheet .sheet-body')
		if (!sheetBody) throw new Error('no sheet body')
		await expect(getComputedStyle(sheetBody).backgroundColor).toBe(
			resolveColor(sheetBody, 'var(--md-sys-color-surface-container-high)'),
		)
		const title = doc.querySelector<HTMLElement>('.help-section-title')
		if (!title) throw new Error('no section title')
		await expect(
			getComputedStyle(title).fontFamily.startsWith('Righteous'),
		).toBe(true)
		await expect(getComputedStyle(title).fontSize).toBe('24px')
		const note = doc.querySelector<HTMLElement>('.page-help-note')
		if (!note) throw new Error('no note')
		await expect(getComputedStyle(note).color).toBe(
			resolveColor(note, 'var(--md-sys-color-on-surface-variant)'),
		)
		await expect(getComputedStyle(note).opacity).toBe('1')

		// @spec components/infrastructure/fan/web/global/page-help "Column alignment"
		await expect(edges('.help-hype-icon', 'right').size).toBe(1)
		await expect(edges('.help-hype-label', 'left').size).toBe(1)
		await expect(edges('.help-hype-label', 'right').size).toBe(1)
		await expect(edges('.help-hype-desc', 'left').size).toBe(1)
		// Each row stays a list item for assistive technology.
		for (const li of rows) {
			await expect(getComputedStyle(li).display).not.toBe('contents')
		}
		// @spec components/infrastructure/fan/web/global/page-help "The flame count is read out"
		// The flames rank the tier, so each set is an image named with its
		// count; the eyes of Watch add nothing to its label and stay hidden.
		await expect(
			rows.map(
				(li) =>
					li
						.querySelector('.help-hype-icon[role="img"]')
						?.getAttribute('aria-label') ?? null,
			),
		).toEqual([null, '炎 1 つ', '炎 2 つ', '炎 3 つ'])

		const replay = doc.querySelector<HTMLElement>(
			'[data-testid="help-replay-hype"]',
		)
		await expect(replay?.textContent).toBe('チュートリアル')
	},
} satisfies Story

/**
 * The Discovery help sheet for a signed-in fan on the artist bubbles: how to
 * find artists (the genre chips open from the search bar), the Concerts
 * view, and unfollowing.
 */
export const Discovery = {
	// The same bottom sheet scroll area as above.
	parameters: {
		a11y: {
			config: {
				rules: [{ id: 'scrollable-region-focusable', enabled: false }],
			},
		},
	},
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	// The sheet opens, and its tips read, with reduced motion and at more
	// contrast too.
	tags: ['reduced-motion', 'more-contrast'],
	render: () =>
		defineAureliaStory({
			template:
				'<page-help page="discovery" view="artists" has-artists.bind="true"></page-help>',
			register: [PageHelp],
			items: [
				Registration.instance(IAuthService, { isAuthenticated: true }),
				Registration.instance(IGuideService, { replay() {} }),
			],
		}),
	play: async ({ canvasElement }) => {
		const host = canvasElement.querySelector('page-help')
		if (!host) throw new Error('no help')
		CustomElement.for<PageHelp>(host).viewModel.open()
		const doc = canvasElement.ownerDocument
		const tips = await waitFor(() => {
			const found = [...doc.querySelectorAll<HTMLElement>('.page-help-tips li')]
			if (found.length !== 2 || found[0].getBoundingClientRect().width === 0) {
				throw new Error('help sheet not open yet')
			}
			return found
		})
		const t = ja.pageHelp.discovery
		// @spec components/infrastructure/fan/web/global/page-help "Discovery help content"
		// The first tip says that tapping the search bar opens the genre chips.
		await expect(tips.map((li) => li.textContent)).toEqual([
			t.genreTip,
			t.searchTip,
		])
		await expect(t.genreTip).toContain('検索バーをタップ')
		// The sheet fades in (a fade alone under reduced motion).
		await waitFor(() => expect(tips[0]).toBeVisible())
		await expect(
			[...doc.querySelectorAll('.help-section-title')].map(
				(h) => h.textContent,
			),
		).toEqual([
			t.findingSectionTitle,
			t.concertsSectionTitle,
			t.unfollowSectionTitle,
		])
	},
} satisfies Story
