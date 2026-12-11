import { createFixture } from '@aurelia/testing'
import { AppTask, IEventAggregator } from 'aurelia'
import { beforeAll, describe, expect, it } from 'vitest'
import { IEarlySnacks } from '../../shared/ui/snack-bar/early-snacks'
import { Snack } from '../../shared/ui/snack-bar/snack'
import { SnackBar } from '../../shared/ui/snack-bar/snack-bar'
import { SnackItem } from '../../shared/ui/snack-bar/snack-item'

describe('a snack published while the app boots', () => {
	// jsdom has no popover API, which a snack uses to show itself.
	beforeAll(() => {
		HTMLElement.prototype.showPopover ??= () => {}
		HTMLElement.prototype.hidePopover ??= () => {}
	})

	// @spec stories/merge-guest-data-on-signup "Guest follows beyond the account's limit are not carried over"
	it('is shown once the snack bar attaches', async () => {
		const { appHost, stop } = await createFixture(
			'<snack-bar></snack-bar>',
			class {},
			[
				SnackBar,
				SnackItem,
				AppTask.creating(IEarlySnacks, () => undefined),
				// As FollowReconcileTask: before any component is attached.
				AppTask.activating(IEventAggregator, (ea) => {
					ea.publish(new Snack('2組は引き継げませんでした'))
				}),
			],
		).started

		expect(appHost.textContent).toContain('2組は引き継げませんでした')
		await stop(true)
	})
})
