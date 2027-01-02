import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor, within } from 'storybook/test'

import type { Notification } from '../../entities/notification'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import { INotificationStore } from '../../services/notification-store'
import { NotificationsRoute } from './notifications-route'

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000)

const item = (
	n: number,
	o: Partial<Notification> & Pick<Notification, 'kind' | 'headline'>,
): Notification => ({
	id: `n-${n}`,
	title: 'ヨルシカ',
	detail: '【11/20】ぴあアリーナMM',
	tourTitle: '前世 2026',
	link: '/tickets',
	createTime: hoursAgo(n),
	...o,
})

const EVERY_KIND: readonly Notification[] = [
	item(1, { kind: 'win', headline: 'チケット当選!!' }),
	item(2, { kind: 'sale', headline: 'チケット発売が決まったよ!' }),
	item(3, {
		kind: 'concerts',
		headline: '新着ライブが3件発表されたよ!!',
		detail: '',
	}),
	item(4, { kind: 'lost', headline: '抽選は落選となりました。' }),
	item(5, {
		kind: 'cancelled',
		headline: '公演は中止になりました。',
		readTime: new Date(),
	}),
]

const meta = {
	title: 'Routes/Notifications',
	component: NotificationsRoute,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof NotificationsRoute>

export default meta
type Story = StoryObj<typeof meta>

const renderWith =
	(notifications: readonly Notification[]): Story['render'] =>
	() =>
		defineAureliaStory({
			template:
				'<au-viewport style="display: block"><notifications-route></notifications-route></au-viewport>',
			register: [NotificationsRoute],
			items: [
				Registration.instance(INotificationStore, {
					state: 'ready',
					notifications,
					refresh: async () => {},
					markRead: async () => {},
				}),
				Registration.instance(IAnalyticsService, { capture: () => {} }),
				Registration.instance(IRouter, { load: async () => true }),
				Registration.instance(IAuthService, {
					isAuthenticated: true,
					ready: Promise.resolve(),
				}),
			],
		})

const cards = (canvasElement: HTMLElement) =>
	waitFor(() => within(canvasElement).getAllByTestId('notifications-item'))

/** One card per kind: icon and colour, the headline first to the eye. */
export const EveryKind = {
	render: renderWith(EVERY_KIND),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/notifications "A win reads at a glance"
		const list = await cards(canvasElement)
		const win = list[0]
		const part = (name: string) => {
			const el = win.querySelector(`.notifications-item-${name}`)
			if (!el) throw new Error(`no ${name}`)
			return el
		}
		const size = (el: Element) =>
			Number.parseFloat(getComputedStyle(el).fontSize)
		await expect(part('headline')).toHaveTextContent('チケット当選!!')
		await expect(part('icon')).toHaveAttribute('data-icon', 'ticket')
		for (const quieter of ['title', 'detail', 'tour', 'time']) {
			await expect(size(part('headline'))).toBeGreaterThan(size(part(quieter)))
		}
		await expect(
			part('headline').compareDocumentPosition(part('detail')) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		// Each kind has an icon of its own.
		const icons = list.map((card) =>
			card.querySelector('.notifications-item-icon')?.getAttribute('data-icon'),
		)
		await expect(new Set(icons).size).toBe(5)
	},
} satisfies Story

/** Two unread and one read: a bar for the unread, muted text for the read. */
export const UnreadAndRead = {
	render: renderWith([
		item(1, { kind: 'win', headline: 'チケット当選!!' }),
		item(2, { kind: 'sale', headline: 'チケット発売が決まったよ!' }),
		item(3, {
			kind: 'lost',
			headline: '抽選は落選となりました。',
			readTime: new Date(),
		}),
	]),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/notifications "Notifications listed"
		const list = await cards(canvasElement)
		await expect(list).toHaveLength(3)
		await expect(
			within(canvasElement).getAllByTestId('notifications-unread'),
		).toHaveLength(2)
		const bar = (el: Element) =>
			Number.parseFloat(getComputedStyle(el).borderInlineStartWidth)
		await expect(bar(list[0])).toBeGreaterThan(bar(list[2]))
		const color = (el: Element) => getComputedStyle(el).color
		await expect(color(list[2])).not.toBe(color(list[0]))
		await expect(getComputedStyle(list[2]).opacity).toBe('1')
	},
} satisfies Story

/** No notification yet. */
export const Empty = {
	render: renderWith([]),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/notifications "Empty"
		await waitFor(() =>
			expect(
				within(canvasElement).getByTestId('notifications-empty'),
			).toBeVisible(),
		)
	},
} satisfies Story
