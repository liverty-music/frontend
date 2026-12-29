import { ILogger, INode, resolve } from 'aurelia'

import type { WaterReport, WaterState } from './water-worker'

/** The water behind the Artists view of Discovery: rippling light, shafts of
 * light and rising air bubbles, drawn into one canvas by a worker. */
export class DiscoveryWater {
	public canvas?: HTMLCanvasElement

	private readonly element = resolve(INode) as HTMLElement
	private readonly logger = resolve(ILogger).scopeTo('DiscoveryWater')
	private worker?: Worker
	private size?: ResizeObserver
	private animation?: MutationObserver

	public attached(): void {
		const element = this.canvas as HTMLCanvasElement
		const worker = new Worker(new URL('./water-worker.ts', import.meta.url), {
			type: 'module',
		})
		this.worker = worker
		worker.onmessage = ({ data }: MessageEvent<WaterReport>) => {
			if (data.error) this.logger.warn('The water failed', data.error)
			if (data.drawn) element.dataset.drawn = 'true'
			if (data.running !== undefined)
				element.dataset.running = String(data.running)
		}
		worker.onerror = (event) =>
			this.logger.warn('The water worker failed', event.message)

		// route/settings "The fan can stop the decorative motion".
		const moving = () => document.documentElement.dataset.animation !== 'off'
		const canvas = element.transferControlToOffscreen()
		this.post({ canvas, moving: moving() }, [canvas])
		// A hidden water has no box, and the worker then stops drawing.
		this.size = new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect
			this.post({ width, height })
		})
		this.size.observe(this.element)
		this.animation = new MutationObserver(() => this.post({ moving: moving() }))
		this.animation.observe(document.documentElement, {
			attributeFilter: ['data-animation'],
		})
	}

	public detaching(): void {
		this.size?.disconnect()
		this.animation?.disconnect()
		this.worker?.terminate()
	}

	private post(state: WaterState, transfer: Transferable[] = []): void {
		this.worker?.postMessage(state, transfer)
	}
}
