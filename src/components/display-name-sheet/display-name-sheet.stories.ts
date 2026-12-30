import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import en from '../../locales/en/translation.json'
import ja from '../../locales/ja/translation.json'
import { IUserStore } from '../../services/user-store'
import { DisplayNameSheet } from './display-name-sheet'

interface Setup {
	/** The display name the fan already has. */
	name?: string
	/** Saving fails. */
	saveFails?: boolean
}

/** Hosts the sheet and opens it, as Settings does. */
class Opener {
	public sheet!: DisplayNameSheet

	public attached(): void {
		this.sheet.open('settings')
	}
}
const OpenerElement = CustomElement.define(
	{
		name: 'display-name-sheet-opener',
		template: '<display-name-sheet component.ref="sheet"></display-name-sheet>',
		dependencies: [DisplayNameSheet],
	},
	Opener,
)

/** The sheet on a phone, over a stand-in for the UserStore. */
function story(setup: Setup = {}) {
	return defineAureliaStory({
		template: '<display-name-sheet-opener></display-name-sheet-opener>',
		register: [OpenerElement, BusyOnClickCustomAttribute],
		items: [
			Registration.instance(IUserStore, {
				currentDisplayName: setup.name ?? null,
				saveDisplayName: async () => {
					if (setup.saveFails) {
						throw new ConnectError('down', Code.Unavailable)
					}
				},
			}),
			Registration.instance(IAnalyticsService, { capture: fn() }),
		],
	})
}

const meta = {
	title: 'Components/DisplayNameSheet',
	component: DisplayNameSheet,
	// A phone; switch the viewport to see other sizes.
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof DisplayNameSheet>

export default meta
type Story = StoryObj<typeof meta>

type Messages = typeof ja.displayName

/** The sheet's content, once it has slid in. */
async function shown(canvasElement: HTMLElement): Promise<HTMLElement> {
	const content = await waitFor(() => {
		const found = canvasElement.ownerDocument.querySelector<HTMLElement>(
			'[data-testid="display-name-sheet"]',
		)
		if (!found?.closest(':popover-open')) throw new Error('no open sheet')
		return found
	})
	await transitionsEnded(content.closest(':popover-open') as Element)
	return content
}

/**
 * The sheet says these messages in both languages, and nothing of it runs past
 * a phone's width.
 */
async function expectMessages(
	content: HTMLElement,
	messages: (m: Messages) => string[],
): Promise<void> {
	const host = content.closest<HTMLElement>('display-name-sheet')
	if (!host) throw new Error('no sheet element')
	await atEveryPhoneWidthAndLanguage(host, async (language) => {
		const m: Messages = language === 'en' ? en.displayName : ja.displayName
		for (const message of [m.label, m.note, m.save, ...messages(m)]) {
			await expect(content.textContent).toContain(message)
		}
		await expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth)
	})
}

/**
 * Close the open sheet at the end of a test run. Chromium intermittently
 * crashes when a story's root is torn down with its sheet still open in the
 * top layer (see the stage setup guide stories).
 */
function closeSheetsAfterTest(): void {
	if (import.meta.env.MODE !== 'test') return
	for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
		el.hidePopover()
	}
}

/** Type a name and save it. */
async function save(content: HTMLElement, name: string): Promise<void> {
	const input = within(content).getByRole('textbox')
	await userEvent.clear(input)
	await userEvent.type(input, name)
	await userEvent.click(within(content).getByTestId('display-name-save'))
}

export const Empty = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement)
		await expect(within(content).getByRole('textbox')).toHaveValue('')
		await expectMessages(content, () => [])
		closeSheetsAfterTest()
	},
} satisfies Story

export const WithName = {
	render: () => story({ name: 'りん🎸' }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement)
		await expect(within(content).getByRole('textbox')).toHaveValue('りん🎸')
		closeSheetsAfterTest()
	},
} satisfies Story

export const TooLong = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement)
		await save(content, 'あ'.repeat(21))
		await expectMessages(content, (m) => [m.problem.tooLong])
		closeSheetsAfterTest()
	},
} satisfies Story

export const InvalidCharacter = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement)
		await save(content, '\u3164')
		await expectMessages(content, (m) => [m.problem.invalid])
		closeSheetsAfterTest()
	},
} satisfies Story

export const SaveFailed = {
	render: () => story({ saveFails: true }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement)
		await save(content, 'りん')
		await waitFor(() =>
			expect(
				within(content).getByTestId('display-name-save-error'),
			).toBeVisible(),
		)
		await expectMessages(content, (m) => [m.saveFailed])
		closeSheetsAfterTest()
	},
} satisfies Story
