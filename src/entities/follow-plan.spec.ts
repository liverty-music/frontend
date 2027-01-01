import { describe, expect, it } from 'vitest'

import type { FollowedArtist, Hype } from './follow'
import {
	FOLLOW_PLAN_TIERS,
	GUEST_FOLLOW_LIMIT,
	keptFollows,
	newFollowPlan,
	tierRank,
	tierSpec,
} from './follow-plan'

const ENTITY = 'components/entity/follow-plan'

describe('the tier table', () => {
	it('lists LIVE HOUSE, HALL and ARENA from smallest to biggest', () => {
		expect(FOLLOW_PLAN_TIERS.map((t) => t.label)).toEqual([
			'LIVE HOUSE',
			'HALL',
			'ARENA',
		])
		expect(
			['liveHouse', 'hall', 'arena'].map((t) => tierRank(t as never)),
		).toEqual([0, 1, 2])
	})

	it(`@spec ${ENTITY} "LiveHouse"`, () => {
		expect(tierSpec('liveHouse')).toMatchObject({
			followLimit: 30,
			monthlyPriceYen: 0,
		})
	})

	it(`@spec ${ENTITY} "Hall"`, () => {
		expect(tierSpec('hall')).toMatchObject({
			followLimit: 50,
			monthlyPriceYen: 300,
		})
	})

	it(`@spec ${ENTITY} "Arena"`, () => {
		expect(tierSpec('arena')).toMatchObject({
			followLimit: 100,
			monthlyPriceYen: 700,
		})
	})

	it('gives a guest the LIVE HOUSE limit', () => {
		expect(GUEST_FOLLOW_LIMIT).toBe(tierSpec('liveHouse').followLimit)
	})

	it('starts a fan who never paid on LIVE HOUSE', () => {
		expect(newFollowPlan()).toEqual({
			tier: 'liveHouse',
			status: 'active',
			keptArtistIds: [],
			billingPageAvailable: false,
		})
	})
})

describe('keptFollows (the keep picker preselection)', () => {
	function follow(id: string, hype: Hype): FollowedArtist {
		return {
			artist: { id, name: id } as FollowedArtist['artist'],
			hype,
			hypeSetBy: 'default',
		}
	}
	const follows = [
		follow('w1', 'watch'),
		follow('h1', 'home'),
		follow('a1', 'away'),
		follow('n1', 'nearby'),
		follow('a2', 'away'),
	]

	it('keeps the highest hype levels first, in list order within a level', () => {
		expect(keptFollows(follows, [], 3).map((f) => f.artist.id)).toEqual([
			'a1',
			'a2',
			'n1',
		])
	})

	it('keeps the picks first, then the highest hype levels', () => {
		expect(keptFollows(follows, ['w1'], 3).map((f) => f.artist.id)).toEqual([
			'w1',
			'a1',
			'a2',
		])
	})

	it('keeps every follow within the limit', () => {
		expect(keptFollows(follows, [], 10)).toHaveLength(5)
	})
})
