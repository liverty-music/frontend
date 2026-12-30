import type { I18N } from '@aurelia/i18n'
import type { IEventAggregator } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import type { Snack } from '../../../shared/ui/snack-bar/snack'
import { createUpdateOffer } from './update-offer'

/** An offer whose published snacks are kept, each with a handle as the bar gives. */
function setup() {
	const apply = vi.fn()
	const published: Snack[] = []
	const dismissals: ReturnType<typeof vi.fn>[] = []
	const ea = {
		publish: (snack: Snack) => {
			const dismiss = vi.fn()
			dismissals.push(dismiss)
			snack.handle = { dismiss }
			published.push(snack)
		},
	} as unknown as IEventAggregator
	const i18n = { tr: (key: string) => key } as unknown as I18N
	const offer = createUpdateOffer(apply)
	return { apply, published, dismissals, offer: () => offer(ea, i18n) }
}

describe('the offer of a new version', () => {
	// @spec components/infrastructure/fan/web/global/snack-bar "The offer appears"
	it('is a snack with an update action that does not leave on its own', () => {
		const { offer, published } = setup()

		offer()

		expect(published[0].message).toBe('pwa.updateAvailable')
		expect(published[0].action?.label).toBe('pwa.updateAction')
		expect(published[0].durationMs).toBe(Number.POSITIVE_INFINITY)
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "Taking the offer"
	it('applies the new version when the fan takes it', () => {
		const { offer, published, apply } = setup()
		offer()
		expect(apply).not.toHaveBeenCalled()

		published[0].action?.callback()

		expect(apply).toHaveBeenCalledOnce()
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "One offer at a time"
	it('takes the place of the earlier offer', () => {
		const { offer, published, dismissals } = setup()
		offer()

		offer()

		expect(dismissals[0]).toHaveBeenCalledOnce()
		expect(published).toHaveLength(2)
		expect(dismissals[1]).not.toHaveBeenCalled()
	})
})
