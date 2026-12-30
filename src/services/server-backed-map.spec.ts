import { describe, expect, it } from 'vitest'

import {
	reactions,
	seededRandom,
	SimulatedServer,
} from '../../test/helpers/simulated-server'
import { KeyedQueue } from './keyed-queue'
import { type Change, ServerBackedMap } from './server-backed-map'

const to =
	(value: string): Change<string> =>
	() =>
		value
const gone: Change<string> = () => undefined
const server = (state: Record<string, string>) => new Map(Object.entries(state))

/** A map whose first read answered `state`. */
function read(state: Record<string, string>): ServerBackedMap<string, string> {
	const map = new ServerBackedMap<string, string>()
	map.answerRead(map.beginRead(), server(state))
	return map
}

describe('ServerBackedMap', () => {
	it('shows a choice from its start and keeps it once accepted', () => {
		const map = read({ a: 'home' })

		const choice = map.start('a', to('away'))
		expect(map.value).toEqual(server({ a: 'away' }))

		map.accept(choice)
		expect(map.value).toEqual(server({ a: 'away' }))
	})

	it('takes back only the refused choice', () => {
		const map = read({ a: 'home', b: 'home', c: 'home' })
		const refused = map.start('b', gone)
		map.accept(map.start('a', to('away')))
		map.start('d', to('nearby'))

		map.refuse(refused)

		// `b` is back at its old place.
		expect([...map.value]).toEqual([
			['a', 'away'],
			['b', 'home'],
			['c', 'home'],
			['d', 'nearby'],
		])
	})

	it('keeps an unanswered choice through an answer', () => {
		const map = read({ a: 'home' })
		const choice = map.start('a', gone)

		map.answerRead(map.beginRead(), server({ a: 'home', b: 'home' }))
		expect(map.value).toEqual(server({ b: 'home' }))

		map.refuse(choice)
		expect(map.value).toEqual(server({ a: 'home', b: 'home' }))
	})

	it('keeps a choice accepted since the read began, and only for that read', () => {
		const map = read({ a: 'home' })
		const running = map.beginRead()
		map.accept(map.start('a', to('away')))

		map.answerRead(running, server({ a: 'home', b: 'home' }))
		expect(map.value).toEqual(server({ a: 'away', b: 'home' }))

		// Changed on another device since: a later read says so.
		map.answerRead(map.beginRead(), server({ a: 'watch' }))
		expect(map.value).toEqual(server({ a: 'watch' }))
	})

	it('drops the answer to a read that began before the one in place', () => {
		const map = read({})
		const first = map.beginRead()
		const second = map.beginRead()

		map.answerRead(second, server({ b: 'home' }))
		map.answerRead(first, server({ a: 'home' }))

		expect(map.value).toEqual(server({ b: 'home' }))
	})

	it('goes on with what it knows when a read fails', () => {
		const map = read({ a: 'home' })

		map.failRead(map.beginRead())

		expect(map.value).toEqual(server({ a: 'home' }))
	})

	it('knows whether a later choice about the same key replaces one', () => {
		const map = read({ a: 'home' })
		const first = map.start('a', to('away'))
		map.start('b', to('away'))
		expect(map.isReplaced(first)).toBe(false)

		const second = map.start('a', to('nearby'))
		expect(map.isReplaced(first)).toBe(true)
		expect(map.isReplaced(second)).toBe(false)

		map.accept(second)
		expect(map.isReplaced(first)).toBe(false)
	})

	describe('a partial choice', () => {
		const level =
			(value: string): Change<string> =>
			(current) =>
				current && value
		const partial = { partial: true }

		it('replaces an earlier partial one, not the choice it was made on', () => {
			const map = read({})
			const follow = map.start('a', to('home'))
			const away = map.start('a', level('away'), partial)
			const nearby = map.start('a', level('nearby'), partial)

			expect(map.isReplaced(follow)).toBe(false)
			expect(map.isReplaced(away)).toBe(true)
			map.start('a', gone)
			expect(map.isReplaced(follow)).toBe(true)
			expect(map.isReplaced(nearby)).toBe(true)
		})

		it('goes with the refused choice it was made on', () => {
			const map = read({})
			const follow = map.start('a', to('home'))
			const away = map.start('a', level('away'), partial)
			const again = map.start('a', to('home'))
			const nearby = map.start('a', level('nearby'), partial)

			map.refuse(follow)

			expect(map.isPending(away)).toBe(false)
			expect(map.isPending(again)).toBe(true)
			expect(map.isPending(nearby)).toBe(true)
			expect(map.value).toEqual(server({ a: 'nearby' }))
		})

		it('stays when the key is there without the refused choice', () => {
			const map = read({ a: 'home' })
			const follow = map.start('a', (current) => current ?? 'home')
			const away = map.start('a', level('away'), partial)

			map.refuse(follow)

			expect(map.isPending(away)).toBe(true)
			expect(map.value).toEqual(server({ a: 'away' }))
		})
	})

	it('holds what the server holds after any order of reads, choices, refusals and sign-outs', async () => {
		for (let seed = 1; seed <= 150; seed++) {
			const random = seededRandom(seed)
			const pick = <T>(list: readonly T[]) =>
				list[Math.floor(random() * list.length)]
			const network = new SimulatedServer(random)

			/** A sign-in: another account, with its own state and its own map. */
			const signIn = () => {
				const account = server({ a: 'home', b: 'watch' })
				const map = new ServerBackedMap<string, string>()
				const calls = new KeyedQueue<string>()
				const readList = () => {
					const running = map.beginRead()
					void network
						.call(() => {
							if (random() < 0.2) throw new Error('unavailable')
							return new Map(account)
						})
						.then(
							(answer) => map.answerRead(running, answer),
							() => map.failRead(running),
						)
				}
				const choose = (key: string, level: string | undefined) => {
					const choice = map.start(key, () => level)
					expect(map.value.get(key)).toBe(level)
					void calls.run(key, () =>
						network
							.call(() => {
								if (random() < 0.3) throw new Error('unavailable')
								if (level === undefined) account.delete(key)
								else account.set(key, level)
							})
							.then(
								() => map.accept(choice),
								() => map.refuse(choice),
							),
					)
				}
				// The first read answers in every order that follows.
				map.answerRead(map.beginRead(), new Map(account))
				return { account, map, readList, choose }
			}

			const sessions = [signIn()]
			for (let i = 0; i < 40; i++) {
				const { readList, choose } = sessions[sessions.length - 1]
				const move = random()
				if (move < 0.2) readList()
				else if (move < 0.5) {
					choose(pick(['a', 'b', 'c']), pick(['home', 'away', undefined]))
				} else if (move < 0.52) sessions.push(signIn())
				else await network.step()
			}
			while (await network.step());
			await reactions()

			for (const { account, map } of sessions) {
				expect([...map.value].toSorted(), `seed ${seed}`).toEqual(
					[...account].toSorted(),
				)
			}
		}
	})
})
