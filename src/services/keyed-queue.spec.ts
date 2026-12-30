import { describe, expect, it, vi } from 'vitest'

import { KeyedQueue } from './keyed-queue'

describe('KeyedQueue', () => {
	it('starts a call at once when nothing about its key is under way', () => {
		const queue = new KeyedQueue<string>()
		const call = vi.fn(async () => {})

		void queue.run('a', call)

		expect(call).toHaveBeenCalledOnce()
	})

	it.each([
		['answered', (first: PromiseWithResolvers<string>) => first.resolve('1')],
		[
			'refused',
			(first: PromiseWithResolvers<string>) => first.reject(new Error('down')),
		],
	])(
		'starts the next call about a key once the one before is %s',
		async (_name, end) => {
			const queue = new KeyedQueue<string>()
			const first = Promise.withResolvers<string>()
			const second = vi.fn(async () => '2')
			const other = vi.fn(async () => 'other')

			const results = Promise.allSettled([
				queue.run('a', () => first.promise),
				queue.run('a', second),
				queue.run('b', other),
			])
			await Promise.resolve()
			expect(other).toHaveBeenCalledOnce()
			expect(second).not.toHaveBeenCalled()

			end(first)
			expect((await results)[1]).toEqual({ status: 'fulfilled', value: '2' })
		},
	)
})
