import { describe, expect, it } from 'vitest'

import {
	isQuestDone,
	isQuestOpen,
	pendingQuests,
	QUEST_KINDS,
	type QuestFacts,
} from './quest'

const SPEC = 'components/entity/quest'

/** A guest who follows nobody, on a browser that can do nothing extra. */
function facts(overrides: Partial<QuestFacts> = {}): QuestFacts {
	return {
		isAuthenticated: false,
		followedCount: 0,
		isOfferedInstalling: false,
		isInstalled: false,
		canReceivePush: false,
		isPushOn: false,
		journeyCount: 0,
		journeyCandidateCount: 0,
		fanHasSetHype: false,
		lineupCount: 0,
		lineupCandidateCount: 0,
		hasSharedTierList: false,
		hasSharedLineup: false,
		...overrides,
	}
}

describe('Quest', () => {
	it(`@spec ${SPEC} "Ordering the Quests a fan can do"`, () => {
		const fan = facts({
			isAuthenticated: true,
			followedCount: 5,
			canReceivePush: true,
		})

		expect(
			pendingQuests({ ...fan, followedCount: 1 }).filter((k) =>
				['push', 'follow', 'hype'].includes(k),
			),
		).toEqual(['follow', 'push', 'hype'])
		expect(QUEST_KINDS[0]).toBe('follow')
	})

	// @spec components/entity/quest "Four followed artists"
	// @spec components/entity/quest "Five followed artists"
	it.each([
		['Four followed artists', 4, false],
		['Five followed artists', 5, true],
	])(`@spec ${SPEC} "%s"`, (_scenario, followedCount, done) => {
		expect(isQuestDone('follow', facts({ followedCount }))).toBe(done)
	})

	it(`@spec ${SPEC} "Guest"`, () => {
		expect(isQuestOpen('sign-up', facts())).toBe(true)
		expect(isQuestDone('sign-up', facts())).toBe(false)
	})

	it(`@spec ${SPEC} "Signed-in fan"`, () => {
		expect(isQuestDone('sign-up', facts({ isAuthenticated: true }))).toBe(true)
	})

	it(`@spec ${SPEC} "Browser that cannot install"`, () => {
		expect(isQuestOpen('install', facts({ isAuthenticated: true }))).toBe(false)
	})

	it(`@spec ${SPEC} "App installed"`, () => {
		expect(isQuestDone('install', facts({ isInstalled: true }))).toBe(true)
	})

	it(`@spec ${SPEC} "Permission blocked"`, () => {
		const blocked = facts({ isAuthenticated: true, canReceivePush: true })

		expect(isQuestOpen('push', blocked)).toBe(true)
		expect(isQuestDone('push', blocked)).toBe(false)
	})

	it(`@spec ${SPEC} "iOS Safari tab"`, () => {
		// The browser exposes no push API until the app runs from the home screen.
		const tab = facts({ isAuthenticated: true, canReceivePush: false })

		expect(isQuestOpen('push', tab)).toBe(false)
	})

	it(`@spec ${SPEC} "Registered"`, () => {
		expect(isQuestDone('push', facts({ isPushOn: true }))).toBe(true)
	})

	it(`@spec ${SPEC} "No concert to pick"`, () => {
		expect(isQuestOpen('journey', facts({ isAuthenticated: true }))).toBe(false)
	})

	it(`@spec ${SPEC} "One journey"`, () => {
		expect(isQuestDone('journey', facts({ journeyCount: 1 }))).toBe(true)
	})

	// What makes `fanHasSetHype` true is the follow store's: see
	// services/follow-store.spec.ts "who set each hype level".
	// @spec components/entity/quest "Every level still the starting one"
	// @spec components/entity/quest "Raised by the app"
	// @spec components/entity/quest "Chosen by the fan"
	it.each([
		['Every level still the starting one', false],
		['Raised by the app', false],
		['Chosen by the fan', true],
	])(`@spec ${SPEC} "%s"`, (_scenario, fanHasSetHype) => {
		const fan = facts({ followedCount: 2, fanHasSetHype })

		expect(isQuestOpen('hype', fan)).toBe(true)
		expect(isQuestDone('hype', fan)).toBe(fanHasSetHype)
	})

	it(`@spec ${SPEC} "Nothing to share"`, () => {
		expect(isQuestOpen('share-lineup', facts({ isAuthenticated: true }))).toBe(
			false,
		)
	})
})
