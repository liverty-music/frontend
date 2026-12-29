import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import { IEmailVerificationRpcClient } from '../../adapter/rpc/client/email-verification-client'
import { ILocalStorage } from '../../adapter/storage/local-storage'
import { ConfirmDialog } from '../../components/confirm-dialog/confirm-dialog'
import { HomeAreaSelector } from '../../components/home-area-selector/home-area-selector'
import { ListItem } from '../../components/list-item/list-item'
import { SettingsConsentRow } from '../../components/settings-consent-row/settings-consent-row'
import { SettingsStatusRow } from '../../components/settings-status-row/settings-status-row'
import { SettingsSwitchRow } from '../../components/settings-switch-row/settings-switch-row'
import { IAppConfig } from '../../config/app-config'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IConsentService } from '../../lib/consent/consent-service'
import { IActionMenuService } from '../../services/action-menu-service'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IFreshSignInService } from '../../services/fresh-sign-in-service'
import { IIdentityVerificationService } from '../../services/identity-verification-service'
import { IPushService } from '../../services/push-service'
import { IUserStore } from '../../services/user-store'
import { SettingsRoute } from './settings-route'

// A route story: every store and service the route resolves is a fake
// registered through `items`, so nothing reaches the network (AGENTS.md,
// "Route stories"). It renders the route's own layout, the grid track and the
// scroll container inside it, which no component story shows.

const items = [
	Registration.instance(IAuthService, {
		isAuthenticated: false,
	}),
	Registration.instance(IUserStore, {
		currentLanguage: 'ja',
		currentHome: null,
		current: undefined,
	}),
	Registration.instance(ILocalStorage, {}),
	Registration.instance(IPushService, {
		resolvePushState: async () => 'disabled',
	}),
	Registration.instance(IErrorBoundaryService, {}),
	Registration.instance(IRouter, { load: async () => true }),
	Registration.instance(IAnalyticsService, { capture: () => {} }),
	Registration.instance(IFollowPlanStore, { plan: undefined }),
	Registration.instance(IAudioEngine, { muted: false, volume: 1 }),
	Registration.instance(IAppConfig, { vapidPublicKey: '' }),
	Registration.instance(IIdentityVerificationService, {
		current: undefined,
		failure: null,
		get: async () => undefined,
		takeVerifiedNotice: () => false,
	}),
	Registration.instance(IConsentService, {
		analytics: true,
		sessionReplay: true,
	}),
	Registration.instance(IActionMenuService, { isLeftHanded: false }),
]

const register = [
	SettingsRoute,
	ListItem,
	SettingsSwitchRow,
	SettingsConsentRow,
	SettingsStatusRow,
	HomeAreaSelector,
	ConfirmDialog,
]

const meta = {
	title: 'Routes/Settings',
	component: SettingsRoute,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	parameters: {
		a11y: {
			config: {
				// The route's scroll container is reached by keyboard through the
				// controls inside it.
				rules: [{ id: 'scrollable-region-focusable', enabled: false }],
			},
		},
	},
} satisfies Meta<typeof SettingsRoute>

export default meta
type Story = StoryObj<typeof meta>

/**
 * The guest's Settings in a box shorter than its content, as the area between
 * the shell's header and bottom bar is on a small phone: the content is
 * taller than the box, so the scroll container must engage.
 */
export const ShortScreen = {
	render: () =>
		defineAureliaStory({
			template:
				'<au-viewport style="display: grid; block-size: 24rem"><settings-route></settings-route></au-viewport>',
			register,
			items,
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/settings "Content track item can shrink"
		const route = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLElement>('settings-route')
			if (!el?.querySelector('[data-testid="settings-scroll"]'))
				throw new Error('route not rendered yet')
			return el
		})
		const main = route.querySelector<HTMLElement>('main')
		const scroll = route.querySelector<HTMLElement>(
			'[data-testid="settings-scroll"]',
		)
		if (!main || !scroll) throw new Error('layout not rendered')
		await expect(getComputedStyle(main).minBlockSize).toBe('0px')
		await expect(getComputedStyle(scroll).overflowY).toBe('auto')
		// The grid item stays inside the route box instead of growing to the
		// content's full height, and the scroll container takes the overflow.
		await expect(main.getBoundingClientRect().height).toBeLessThanOrEqual(
			route.getBoundingClientRect().height + 1,
		)
		await expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight)
	},
} satisfies Story

// A signed-in fan with every kind of row: status rows with an action, rows
// with an icon, a value and a caret, switch rows with and without a
// description, the volume row, consent rows, rows without an icon, Sign Out
// and Delete account. Positions are asserted as numbers: a screenshot
// baseline would accept whatever was recorded first.
// A key registered twice resolves to the first one, so this list repeats the
// fakes it shares with `items` instead of overriding them.
const signedInItems = [
	// The email verification sheet, closed until the email row is tapped.
	Registration.instance(IEmailVerificationRpcClient, {}),
	Registration.instance(IFreshSignInService, { discard: () => {} }),
	Registration.instance(ILocalStorage, {}),
	Registration.instance(IErrorBoundaryService, {}),
	Registration.instance(IRouter, { load: async () => true }),
	Registration.instance(IAnalyticsService, { capture: () => {} }),
	Registration.instance(IAudioEngine, { muted: false, volume: 1 }),
	Registration.instance(IConsentService, {
		analytics: true,
		sessionReplay: true,
	}),
	Registration.instance(IActionMenuService, { isLeftHanded: false }),
	Registration.instance(IAuthService, {
		isAuthenticated: true,
		user: { profile: {} },
	}),
	Registration.instance(IUserStore, {
		currentLanguage: 'ja',
		currentHome: 'JP-13',
		current: {
			email: 'fan@example.com',
			emailVerified: false,
			fullName: '山田 太郎',
			phoneNumber: '+819012345678',
		},
		refresh: async () => undefined,
	}),
	Registration.instance(IPushService, {
		resolvePushState: async () => 'enabled',
	}),
	Registration.instance(IFollowPlanStore, {
		plan: { tier: 'liveHouse' },
		ensureLoaded: async () => {},
	}),
	Registration.instance(IAppConfig, {
		vapidPublicKey: 'key',
		releaseVersion: 'v1.128.1',
	}),
	Registration.instance(IIdentityVerificationService, {
		current: undefined,
		failure: null,
		loaded: true,
		get: async () => undefined,
		takeVerifiedNotice: () => false,
	}),
]

const signedIn = {
	render: () =>
		defineAureliaStory({
			template:
				'<au-viewport style="display: grid; block-size: 100rem"><settings-route></settings-route></au-viewport>',
			register,
			items: signedInItems,
		}),
}

async function rendered(canvasElement: HTMLElement): Promise<HTMLElement[]> {
	return waitFor(() => {
		const rows = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'.settings-card .list-row',
			),
		]
		if (rows.length < 21) throw new Error(`${rows.length} rows rendered`)
		return rows
	})
}

const q = (root: Element, selector: string) => {
	const el = root.querySelector<HTMLElement>(selector)
	if (!el) throw new Error(`no ${selector}`)
	return el
}

const box = (el: Element) => el.getBoundingClientRect()

const centre = (el: Element) => box(el).top + box(el).height / 2

/** Centre of the first line of an element that holds text. */
const firstLine = (el: Element) => {
	const style = getComputedStyle(el)
	return (
		box(el).top +
		Number.parseFloat(style.paddingTop) +
		Number.parseFloat(style.lineHeight) / 2
	)
}

/** The row of the switch named `label`. */
const rowOf = (rows: HTMLElement[], label: string) => {
	const row = rows.find((r) => r.textContent?.includes(label))
	if (!row) throw new Error(`no row ${label}`)
	return row
}

const LABEL = '.list-item-label, .settings-row-label, .settings-sign-out-text'

export const SignedInRows = {
	...signedIn,
	play: async ({ canvasElement }) => {
		await atWidth(360, async () => {
			const rows = await rendered(canvasElement)

			// @spec components/infrastructure/fan/web/route/settings "Labels line up"
			const starts = rows.map((row) => {
				const card = row.closest('.settings-card') as HTMLElement
				return [
					row.textContent?.trim().slice(0, 12),
					Math.round(box(q(row, LABEL)).left - box(card).left),
				]
			})
			// The card's 1 px border, 16 px, the 24 px leading place and 12 px.
			await expect(starts.filter(([, x]) => x !== 53)).toEqual([])
			await expect(
				canvasElement.querySelector('.settings-volume-row'),
			).not.toBeNull()

			// A card clips what leaves it, so each row draws its focus ring inside.
			const targets = rows.filter((row) => row.matches('button, a'))
			for (const row of targets) {
				row.focus({ focusVisible: true } as FocusOptions)
				await expect(
					Number.parseFloat(getComputedStyle(row).outlineOffset),
					row.textContent?.trim().slice(0, 12),
				).toBeLessThan(0)
			}
			await expect(targets.length).toBeGreaterThan(0)

			// @spec components/infrastructure/fan/web/route/settings "A switch row without a description"
			// @spec components/infrastructure/fan/web/route/settings "Toggle beside a single line"
			const push = rowOf(rows, 'プッシュ通知')
			const [icon, label, track] = [
				q(push, '.settings-icon'),
				q(push, '.settings-row-label'),
				q(push, '.settings-toggle-track'),
			]
			await expect(Math.abs(centre(icon) - centre(label))).toBeLessThanOrEqual(
				0.5,
			)
			await expect(Math.abs(centre(track) - centre(label))).toBeLessThanOrEqual(
				0.5,
			)
			await expect(
				Math.abs(
					box(track).top -
						box(push).top -
						(box(push).bottom - box(track).bottom),
				),
			).toBeLessThanOrEqual(1)

			// Every one-line row: its parts are centred in the row.
			let oneLine = 0
			for (const row of rows) {
				const supporting = row.querySelector(':scope > .list-row-supporting')
				if (supporting && getComputedStyle(supporting).display !== 'none')
					continue
				// A wrapped label keeps the other parts on its first line.
				if (box(q(row, ':scope > .list-row-headline')).height > 33) continue
				oneLine++
				for (const part of row.querySelectorAll(
					':scope > .list-row-leading, :scope > .list-row-headline, :scope > .list-row-trailing',
				)) {
					await expect(
						Math.abs(centre(part) - centre(row)),
						`${row.textContent?.trim().slice(0, 12)} ${part.className}`,
					).toBeLessThanOrEqual(1)
				}
			}
			// The rows that show a current state have a second line, so are not counted.
			await expect(oneLine).toBeGreaterThanOrEqual(11)
		})
	},
} satisfies Story

/** Switches beside descriptions, and the consent rows' disclosure. */
export const SignedInToggles = {
	...signedIn,
	play: async ({ canvasElement }) => {
		// 320 px, where the 左利きモード description takes two lines; at 360 px it
		// fits on one.
		await atWidth(320, async () => {
			const rows = await rendered(canvasElement)

			// @spec components/infrastructure/fan/web/route/settings "Toggle paired with a long multi-line description"
			// @spec components/infrastructure/fan/web/route/settings "Toggle vertical alignment against multi-line content"
			const left = rowOf(rows, '左利きモード')
			const desc = q(left, '.settings-toggle-desc')
			const track = q(left, '.settings-toggle-track')
			const thumb = q(track, '.settings-toggle-thumb')
			const card = left.closest('.settings-card') as HTMLElement
			await expect(box(desc).height).toBeGreaterThan(20)
			await expect(Math.round(box(track).width)).toBe(52)
			await expect(box(thumb).left).toBeGreaterThanOrEqual(box(track).left)
			await expect(box(thumb).right).toBeLessThanOrEqual(box(track).right)
			await expect(box(track).right).toBeLessThanOrEqual(box(card).right)
			await expect(
				Math.abs(centre(track) - firstLine(q(left, '.settings-row-label'))),
			).toBeLessThanOrEqual(0.5)

			// @spec components/infrastructure/fan/web/route/settings "Collapsed description with expand affordance"
			const analytics = rowOf(rows, '利用状況を共有する')
			const disclosure = q(analytics, '.settings-expand')
			const description = q(analytics, '.settings-toggle-desc')
			const caret = q(analytics, '.settings-expand-caret')
			const label = q(analytics, '.settings-row-label')
			await expect(getComputedStyle(description).display).toBe('none')
			// Beside the label's last line.
			const lastLine =
				box(label).bottom -
				Number.parseFloat(getComputedStyle(label).lineHeight) / 2
			await expect(Math.abs(centre(caret) - lastLine)).toBeLessThanOrEqual(1)
			await expect(box(caret).left).toBeGreaterThanOrEqual(box(label).right)

			// @spec components/infrastructure/fan/web/route/settings "Switch remains operable and accessibly separate"
			const toggle = q(analytics, '[role="switch"]')
			await expect(toggle).toHaveAttribute('aria-checked', 'true')
			await expect(disclosure.contains(toggle)).toBe(false)
			await expect(box(toggle).width).toBeGreaterThanOrEqual(24)
			await expect(box(toggle).height).toBeGreaterThanOrEqual(24)

			// @spec components/infrastructure/fan/web/route/settings "Expanding and collapsing the description"
			// @spec components/infrastructure/fan/web/route/settings "A long description"
			await userEvent.click(disclosure)
			await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
			await transitionsEnded(analytics)
			// @spec components/infrastructure/fan/web/global/design-tokens "A consent description"
			const paragraphs = [...description.querySelectorAll('p')]
			await expect(paragraphs).toHaveLength(3)
			for (const paragraph of paragraphs) {
				await expect(box(paragraph).width).toBe(box(description).width)
				await expect(getComputedStyle(paragraph).opacity).toBe('1')
			}
			await expect(getComputedStyle(description).opacity).toBe('1')
			// It reaches the row's end padding, under the switch.
			await expect(
				Math.round(box(analytics).right - box(description).right),
			).toBe(16)
			await expect(box(description).top).toBeGreaterThanOrEqual(
				box(toggle).bottom - 1,
			)
			await userEvent.click(disclosure)
			await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
			await expect(toggle).toHaveAttribute('aria-checked', 'true')

			// @spec components/infrastructure/fan/web/route/settings "No expand affordance when nothing to expand"
			await expect(
				rowOf(rows, '効果音').querySelector('.settings-expand'),
			).toBeNull()
		})
	},
} satisfies Story

/**
 * The language choices are list items none of which has an icon, so no leading
 * place is kept: each name starts at the row's start padding.
 */
export const LanguageChoices = {
	...signedIn,
	play: async ({ canvasElement }) => {
		const rows = await rendered(canvasElement)
		await userEvent.click(rowOf(rows, '言語'))
		const options = await waitFor(() => {
			const found = [
				...canvasElement.querySelectorAll<HTMLElement>('.language-option'),
			]
			if (!found.length || box(found[0]).width === 0)
				throw new Error('the language sheet is not shown')
			return found
		})

		// Only the chosen language keeps the selected fill.
		const chosen = options.filter(
			(o) => getComputedStyle(o).backgroundColor !== 'rgba(0, 0, 0, 0)',
		)
		await expect(chosen).toHaveLength(1)
		await expect(chosen[0]).toHaveAttribute('aria-checked', 'true')

		// @spec components/infrastructure/fan/web/global/ui-primitives "A list with no icons"
		for (const option of options) {
			await expect(
				box(q(option, '.list-row-headline')).left - box(option).left,
			).toBe(16)
		}
	},
} satisfies Story
