import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { describe, expect, it, vi } from 'vitest'

import ja from '../../src/locales/ja/translation.json'
import type { TicketView } from '../../src/routes/tickets/ticket-view'
import { AdmissionStamp } from '../../src/routes/tickets/virtual-ticket/admission-stamp'
import { VirtualTicket } from '../../src/routes/tickets/virtual-ticket/virtual-ticket'

// A browser with HTML-in-Canvas: the renderer is replaced, so the test sees
// only what the component does to the DOM around it. Like the real one, each
// renderer makes its own canvas and takes it out of the page when destroyed.
const renderers = vi.hoisted(() => ({
	made: [] as {
		canvas: HTMLCanvasElement
		destroy: ReturnType<typeof vi.fn>
		impact: ReturnType<typeof vi.fn>
	}[],
}))
vi.mock('../../src/routes/tickets/virtual-ticket/ticket-renderer', () => ({
	sheetSupported: () => true,
	TicketRenderer: {
		create: vi.fn(async () => {
			const canvas = document.createElement('canvas')
			const renderer = {
				canvas,
				destroy: vi.fn(() => canvas.remove()),
				drawSheet: vi.fn(),
				resize: vi.fn(),
				setCover: vi.fn(),
				showBack: vi.fn(),
				setLook: vi.fn(),
				tiltTo: vi.fn(),
				release: vi.fn(),
				impact: vi.fn(),
			}
			renderers.made.push(renderer)
			return renderer
		}),
	},
}))

const i18n = I18nConfiguration.customize((options) => {
	options.initOptions = {
		lng: 'ja',
		resources: { ja: { translation: ja } },
		fallbackLng: 'ja',
		interpolation: { escapeValue: false },
	}
})

const TICKET: TicketView = {
	id: 'ticket-1',
	eventId: 'event-1',
	orderId: 'order-1',
	userId: 'user-1',
	resaleWithoutConsentProhibited: true,
	state: 'not-entered',
	admitTime: null,
	seatTypeName: 'S席',
}

describe('virtual-ticket drawn as a sheet', () => {
	it('draws with one renderer, in its canvas, and leaves the DOM whole when closed', async () => {
		renderers.made.length = 0
		const host = { shown: true, ticket: TICKET }
		const fixture = await createFixture
			.html(
				'<virtual-ticket if.bind="shown" event.bind="null" ticket.bind="ticket"></virtual-ticket>',
			)
			.component(host)
			.deps(i18n, VirtualTicket, AdmissionStamp)
			.build().started
		const root = fixture.appHost
		const sheets = () => root.querySelectorAll('canvas.virtual-ticket-sheet')
		const card = () => root.querySelector('.virtual-ticket-card')

		// Opened: the card lies inside the one canvas, inside the fit box.
		await vi.waitFor(() => expect(sheets()).toHaveLength(1))
		expect(renderers.made).toHaveLength(1)
		expect(card()?.parentElement).toBe(sheets()[0])
		expect(sheets()[0].parentElement?.classList).toContain('virtual-ticket-fit')
		await vi.waitFor(() =>
			expect(card()?.getAttribute('data-sheeted')).toBe('true'),
		)
		const kept = card()

		// Closed: the card is out of the canvas before the renderer removes it.
		host.shown = false
		await tasksSettled()
		expect(renderers.made[0].destroy).toHaveBeenCalledTimes(1)
		expect(kept?.parentElement?.classList).toContain('virtual-ticket-fit')

		// Opened again, even in a view Aurelia kept: a new renderer and canvas.
		host.shown = true
		await tasksSettled()
		await vi.waitFor(() => expect(renderers.made).toHaveLength(2))
		await vi.waitFor(() =>
			expect(card()?.parentElement).toBe(renderers.made[1].canvas),
		)
		expect(sheets()).toHaveLength(1)
		await fixture.stop(true)
	})

	it('draws the stamp’s impact once, through the sheet, after the drawing has settled', async () => {
		renderers.made.length = 0
		const host = {
			ticket: { ...TICKET, state: 'entered' as const, admitTime: new Date() },
		}
		const fixture = await createFixture
			.html(
				'<virtual-ticket event.bind="null" ticket.bind="ticket" press-stamp.bind="true"></virtual-ticket>',
			)
			.component(host)
			.deps(i18n, VirtualTicket, AdmissionStamp)
			.build().started
		const root = fixture.appHost

		// The stamp waits for the sheet, then lands, and the impact follows.
		await vi.waitFor(
			() => expect(root.querySelector('[data-stamp="press"]')).not.toBeNull(),
			{ timeout: 10_000 },
		)
		const { impact } = renderers.made[0]
		await vi.waitFor(() => expect(impact).toHaveBeenCalled(), {
			timeout: 5000,
		})
		const [x, y] = impact.mock.calls[0]
		// On the stub, towards the right.
		expect(x).toBeGreaterThan(0.6)
		expect(y).toBeGreaterThan(0.8)
		expect(
			root.querySelector('.virtual-ticket-card')?.hasAttribute('data-thump'),
		).toBe(true)
		await new Promise((r) => setTimeout(r, 600))
		expect(impact).toHaveBeenCalledTimes(1)
		await fixture.stop(true)
	})
})
