import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { Notification } from '../../src/entities/notification'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { NotificationsRoute } from '../../src/routes/notifications/notifications-route'
import { IAuthService } from '../../src/services/auth-service'
import { INotificationStore } from '../../src/services/notification-store'
import { createMockAnalytics } from '../helpers/mock-analytics'

const NOW = new Date('2026-11-07T12:00:00Z')

function notification(init: Partial<Notification>): Notification {
	return {
		id: 'n-1',
		kind: 'lost',
		title: 'ヨルシカ',
		headline: '抽選は落選となりました。',
		detail: '【11/20】ぴあアリーナMM',
		tourTitle: '前世 2026',
		link: '/tickets',
		createTime: new Date(NOW.getTime() - 2 * 60 * 60 * 1000),
		...init,
	}
}

const mounted: { stop: (dispose?: boolean) => unknown }[] = []

async function render(
	state: {
		state?: 'loading' | 'ready' | 'error'
		notifications?: readonly Notification[]
		isAuthenticated?: boolean
	},
	lng: 'ja' | 'en' = 'ja',
) {
	const store = {
		state: state.state ?? 'ready',
		cause: 'service',
		notifications: state.notifications ?? [],
		refresh: vi.fn(async () => {}),
		markRead: vi.fn(async () => {}),
	}
	const router = { load: vi.fn(async () => true) }
	const analytics = createMockAnalytics()
	const fixture = await createFixture
		.html('<notifications-route></notifications-route>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng,
					resources: { ja: { translation: ja }, en: { translation: en } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(INotificationStore, store),
			Registration.instance(IRouter, router),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IAuthService, {
				isAuthenticated: state.isAuthenticated ?? true,
				ready: Promise.resolve(),
			}),
			BusyOnClickCustomAttribute,
			NotificationsRoute,
		)
		.build().started
	mounted.push(fixture)
	await tasksSettled()
	const host = fixture.appHost
	const items = () => [
		...host.querySelectorAll<HTMLButtonElement>(
			'[data-testid="notifications-item"]',
		),
	]
	const vm = CustomElement.for<NotificationsRoute>(
		host.querySelector('notifications-route') as HTMLElement,
	).viewModel
	const ea = fixture.container.get(IEventAggregator)
	return { store, router, analytics, host, items, vm, ea }
}

describe('NotificationsRoute', () => {
	afterEach(async () => {
		vi.useRealTimers()
		for (const fixture of mounted.splice(0)) await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/notifications "Notifications listed"
	it('lists the notifications in order, marking unread ones and dimming read ones', async () => {
		vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
		const { items } = await render({
			notifications: [
				notification({ id: 'newest', title: 'A newest' }),
				notification({ id: 'read', title: 'A read', readTime: NOW }),
				notification({ id: 'oldest', title: 'A oldest' }),
			],
		})

		const shown = items()
		expect(
			shown.map(
				(i) => i.querySelector('.notifications-item-title')?.textContent,
			),
		).toEqual(['A newest', 'A read', 'A oldest'])
		expect(shown.map((i) => i.getAttribute('data-read'))).toEqual([
			'false',
			'true',
			'false',
		])
		expect(
			shown.map(
				(i) => i.querySelector('[data-testid="notifications-unread"]') !== null,
			),
		).toEqual([true, false, true])
	})

	it('shows the headline, detail and tour as lines of their own, and none that is empty', async () => {
		const { items } = await render({
			notifications: [
				notification({ id: 'n-1' }),
				notification({ id: 'n-2', detail: '', tourTitle: '' }),
			],
		})

		const line = (i: number, name: string) => {
			const item = items()[i]
			return item
				.querySelector(`.notifications-item-${name}`)
				?.textContent?.trim()
		}
		expect(line(0, 'headline')).toBe('抽選は落選となりました。')
		expect(line(0, 'detail')).toBe('【11/20】ぴあアリーナMM')
		expect(line(0, 'tour')).toBe('前世 2026')
		expect(line(1, 'detail')).toBeUndefined()
		expect(line(1, 'tour')).toBeUndefined()
	})

	it('shows the sent time relative to now for 24 hours and as month/day before that', async () => {
		vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
		const time = (i: HTMLElement) =>
			i.querySelector('.notifications-item-time')?.textContent
		const notifications = [
			notification({ id: 'a' }),
			notification({
				id: 'b',
				createTime: new Date(NOW.getTime() - 25 * 60 * 60 * 1000),
			}),
		]

		const ja = await render({ notifications })
		expect(time(ja.items()[0])).toBe('2時間前')
		expect(time(ja.items()[1])).toBe('11/6')

		const english = await render({ notifications }, 'en')
		expect(time(english.items()[0])).toBe('2 hours ago')
	})

	// @spec components/infrastructure/fan/web/route/notifications "Empty"
	it('says there is no notification yet', async () => {
		const { host } = await render({ notifications: [] })

		expect(
			host.querySelector('[data-testid="notifications-empty"]')?.textContent,
		).toBe('まだ通知はないよ。新しいライブが見つかったらすぐ知らせるね')
	})

	// @spec components/infrastructure/fan/web/global/i18n "Empty notifications in English"
	it('says it in English too', async () => {
		const { host } = await render({ notifications: [] }, 'en')

		expect(
			host.querySelector('[data-testid="notifications-empty"]')?.textContent,
		).toBe("Nothing yet. We'll ping you the moment a new show turns up")
	})

	it('offers a retry when the list cannot be loaded', async () => {
		const { host, store } = await render({ state: 'error' })
		const retry = host.querySelector<HTMLButtonElement>(
			'[data-testid="notifications-error"] button',
		)

		// @spec components/infrastructure/fan/web/global/ui-primitives "Any screen that cannot be read"
		expect(retry?.textContent).toBe('もう一度試す')
		retry?.click()

		expect(store.refresh).toHaveBeenCalledTimes(1)
	})

	// @spec components/infrastructure/fan/web/route/notifications "Tap an unread item"
	it('marks the tapped item read and opens its link', async () => {
		const { items, store, router } = await render({
			notifications: [notification({ id: 'win', link: '/tickets' })],
		})

		items()[0].click()

		expect(store.markRead).toHaveBeenCalledWith('win')
		expect(router.load).toHaveBeenCalledWith('/tickets')
	})

	// @spec components/infrastructure/fan/web/route/notifications "Tap a new-concert item"
	it('reports the opened item with its type, and the path without its query', async () => {
		const { items, analytics } = await render({
			notifications: [
				notification({
					id: 'new',
					type: 'new_concerts',
					link: '/timetable?artist=a-1&notification=new',
				}),
			],
		})

		items()[0].click()

		expect(analytics.capture.mock.calls).toEqual([
			[
				'notification.opened',
				{
					notification_id: 'new',
					type: 'new_concerts',
					path: '/timetable',
					source: 'notification_center',
				},
			],
		])
	})

	// @spec components/infrastructure/fan/web/route/notifications "Guest"
	it('sends a guest to the welcome page with a notice', async () => {
		const { vm, ea } = await render({ isAuthenticated: false })
		const snacks: Snack[] = []
		ea.subscribe(Snack, (snack) => {
			snacks.push(snack)
		})

		expect(await vm.canLoad()).toBe('/welcome')
		expect(snacks).toHaveLength(1)
		expect(snacks[0].message).toBe('通知を見るにはログインが必要です。')
	})

	it('lets a signed-in fan in', async () => {
		const { vm } = await render({})

		expect(await vm.canLoad()).toBe(true)
	})
})
