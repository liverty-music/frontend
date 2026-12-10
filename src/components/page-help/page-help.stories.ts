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
	globals: { viewport: { value: 'mobile1', isRotated: false } },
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
 * find artists (one tip: the search bar) and the free plan's follow limit, the
 * Concerts view, unfollowing, and how to reach support.
 */
export const Discovery = {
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
			if (found.length !== 1 || found[0].getBoundingClientRect().width === 0) {
				throw new Error('help sheet not open yet')
			}
			return found
		})
		const t = ja.pageHelp.discovery
		// @spec components/infrastructure/fan/web/global/page-help "Discovery help content"
		// One tip: the search bar finds an artist by name.
		await expect(tips.map((li) => li.textContent)).toEqual([t.searchTip])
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
			ja.pageHelp.support.title,
		])
	},
} satisfies Story

/** Opens the sheet of `page` and resolves its section titles once shown. */
async function openSheet(canvasElement: HTMLElement): Promise<string[]> {
	const host = canvasElement.querySelector('page-help')
	if (!host) throw new Error('no help')
	CustomElement.for<PageHelp>(host).viewModel.open()
	const doc = canvasElement.ownerDocument
	const contact = await waitFor(
		() => {
			const found = doc.querySelector<HTMLAnchorElement>(
				'[data-testid="help-contact"]',
			)
			if (!found?.getBoundingClientRect().width) {
				throw new Error('help sheet not open yet')
			}
			return found
		},
		{ timeout: 5000 },
	)
	// @spec components/infrastructure/fan/web/global/page-help "Contact from help"
	await expect(contact.getAttribute('href')).toBe(
		'mailto:support@liverty-music.app',
	)
	return [...doc.querySelectorAll('.help-section-title')].map(
		(h) => h.textContent ?? '',
	)
}

function sheet(page: 'discovery' | 'timetable', isAuthenticated: boolean) {
	return () =>
		defineAureliaStory({
			template: `<page-help page="${page}" view="artists"></page-help>`,
			register: [PageHelp],
			items: [
				Registration.instance(IAuthService, { isAuthenticated }),
				Registration.instance(IGuideService, { replay() {} }),
			],
		})
}

/** A guest's Discovery help: no Concerts view, and the guest's follow limit. */
export const DiscoveryGuest = {
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	render: sheet('discovery', false),
	play: async ({ canvasElement }) => {
		const t = ja.pageHelp.discovery
		await expect(await openSheet(canvasElement)).toEqual([
			t.findingSectionTitle,
			t.unfollowSectionTitle,
			ja.pageHelp.support.title,
		])
		await expect(
			canvasElement.ownerDocument.querySelector(
				'[data-testid="help-follow-limit"]',
			)?.textContent,
		).toBe(t.limitGuest)
	},
} satisfies Story

/** The Timetable help: the stage lanes, concert details and sharing. */
export const Timetable = {
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	render: sheet('timetable', true),
	play: async ({ canvasElement }) => {
		const t = ja.pageHelp.timetable
		await expect(await openSheet(canvasElement)).toEqual([
			t.lanesSectionTitle,
			t.detailsSectionTitle,
			t.shareSectionTitle,
			ja.pageHelp.support.title,
		])
	},
} satisfies Story
