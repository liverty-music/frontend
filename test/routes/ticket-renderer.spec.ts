import { Application, Container } from 'pixi.js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TICKET_LOOKS } from '../../src/routes/tickets/virtual-ticket/ticket-presets'
import { TicketRenderer } from '../../src/routes/tickets/virtual-ticket/ticket-renderer'
import { TicketSheet } from '../../src/routes/tickets/virtual-ticket/ticket-sheet'

// jsdom has no WebGL, so the art, which compiles a shader, is replaced.
vi.mock('../../src/routes/tickets/virtual-ticket/ticket-art', () => ({
	TicketArt: class {
		constructor() {
			throw new Error('shader failed')
		}
	},
	createHoloFilter: () => ({}),
	holoUniformsOf: () => ({ uTilt: [0, 0] }),
	applyLook: () => {},
}))

const look = TICKET_LOOKS.default

describe('a start that fails halfway leaves nothing running', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	it('destroys the application, and with it the WebGL context, when the art cannot be made', async () => {
		vi.spyOn(Application.prototype, 'init').mockImplementation(async function (
			this: Application,
		) {
			this.renderer = {
				events: { setTargetElement: () => {} },
			} as unknown as Application['renderer']
		})
		const destroy = vi
			.spyOn(Application.prototype, 'destroy')
			.mockImplementation(() => {})

		await expect(
			TicketRenderer.create({
				hue: 0,
				paper: 0xffffff,
				look,
				split: 0.54,
				still: true,
				resolution: 1,
			}),
		).rejects.toThrow('shader failed')

		expect(destroy).toHaveBeenCalledWith(
			{ removeView: true, releaseGlobalResources: true },
			{ children: true },
		)
	})

	it('listens for no paint when the sheet cannot be made', async () => {
		// jsdom has none; the sheet places the sides with one.
		vi.stubGlobal('DOMMatrix', class {})
		const canvas = Object.assign(document.createElement('canvas'), {
			requestPaint: vi.fn(),
			// The last step of making the sheet.
			updateElementGeometry: () => {
				throw new Error('no geometry')
			},
		})
		const listen = vi.spyOn(canvas, 'addEventListener')
		const front = document.createElement('div')
		const back = document.createElement('div')
		canvas.append(front, back)

		expect(
			() =>
				new TicketSheet({ view: new Container() } as never, {
					canvas,
					front,
					back,
					width: 320,
					height: 544,
					margin: 56,
					outline: { radius: 16, tear: 0.76, notch: 11 },
					look,
					resolution: 1,
				}),
		).toThrow('no geometry')

		expect(listen).not.toHaveBeenCalledWith('paint', expect.anything())
	})
})
