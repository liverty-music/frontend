import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ja from '../../src/locales/ja/translation.json'
import type { LineupDemoModel } from '../../src/routes/timetable/share/lineup-demo'
import { LineupDemo } from '../../src/routes/timetable/share/lineup-demo'

const renderPoster = vi.hoisted(() => vi.fn<() => Promise<Blob>>())
vi.mock('../../src/routes/timetable/share/lineup-image', () => ({
	renderPoster,
}))

let stop: (() => unknown) | undefined
afterEach(async () => {
	await stop?.()
	stop = undefined
})

async function render() {
	URL.createObjectURL = vi.fn(() => 'blob:poster')
	URL.revokeObjectURL = vi.fn()
	const fixture = await createFixture(
		'<au-compose component.bind="component" model.bind="model"></au-compose>',
		class {
			public component = LineupDemo
			public model = {
				event: { id: 'ev-1', artistName: 'Vaundy' },
				image: {},
			} as unknown as LineupDemoModel
		},
		[
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
				}
			}),
		],
	).started
	stop = () => fixture.stop(true)
	return () => fixture.appHost.querySelector<HTMLElement>('.lineup-demo')
}

describe('the sample in the empty live lineup preview', () => {
	it('holds still until its poster is drawn', async () => {
		let draw: (blob: Blob) => void = () => {}
		renderPoster.mockImplementation(
			() =>
				new Promise((resolve) => {
					draw = resolve
				}),
		)
		const demo = await render()
		await vi.waitFor(() => expect(renderPoster).toHaveBeenCalled())
		await tasksSettled()

		expect(demo()).not.toBe(null)
		expect(demo()?.hasAttribute('data-ready')).toBe(false)

		draw(new Blob(['png']))
		await vi.waitFor(() =>
			expect(demo()?.hasAttribute('data-ready')).toBe(true),
		)
	})

	it('goes away when its poster cannot be drawn', async () => {
		renderPoster.mockRejectedValue(new Error('no canvas'))
		const demo = await render()

		await vi.waitFor(() => expect(demo()).toBe(null))
	})
})
