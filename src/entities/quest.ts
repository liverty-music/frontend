/**
 * A Quest is one next step the app invites a fan to take so that it serves them
 * better (OpenSpec `components/entity/quest`).
 */
export type QuestKind =
	| 'follow'
	| 'sign-up'
	| 'install'
	| 'push'
	| 'journey'
	| 'hype'
	| 'share-tier-list'
	| 'share-lineup'

/** Every kind, highest priority first. */
export const QUEST_KINDS: readonly QuestKind[] = [
	'follow',
	'sign-up',
	'install',
	'push',
	'journey',
	'hype',
	'share-tier-list',
	'share-lineup',
]

/** The number of followed artists that does the follow Quest. */
export const FOLLOW_QUEST_COUNT = 5

/** What the app knows about this fan on this device. */
export interface QuestFacts {
	isAuthenticated: boolean
	followedCount: number
	/** The fan is offered installing ("Who is offered installing"). */
	isOfferedInstalling: boolean
	isInstalled: boolean
	/** This browser can receive push notifications, blocked ones included. */
	canReceivePush: boolean
	/** Notifications are allowed and this browser is registered for push. */
	isPushOn: boolean
	journeyCount: number
	/** Concerts whose ticket journey the ticket-tearing pick screen offers. */
	journeyCandidateCount: number
	fanHasSetHype: boolean
	/** Concerts in the live lineup. */
	lineupCount: number
	/** Concerts to pick for the live lineup. */
	lineupCandidateCount: number
	hasSharedTierList: boolean
	hasSharedLineup: boolean
}

interface Rule {
	isOpen(facts: QuestFacts): boolean
	isDone(facts: QuestFacts): boolean
}

const RULES: Record<QuestKind, Rule> = {
	follow: {
		isOpen: () => true,
		isDone: (f) => f.followedCount >= FOLLOW_QUEST_COUNT,
	},
	'sign-up': {
		isOpen: (f) => !f.isAuthenticated,
		isDone: (f) => f.isAuthenticated,
	},
	install: {
		isOpen: (f) => f.isOfferedInstalling,
		isDone: (f) => f.isInstalled,
	},
	push: {
		isOpen: (f) => f.isAuthenticated && f.canReceivePush,
		isDone: (f) => f.isPushOn,
	},
	journey: {
		isOpen: (f) =>
			f.isAuthenticated && (f.journeyCount > 0 || f.journeyCandidateCount > 0),
		isDone: (f) => f.journeyCount > 0,
	},
	hype: {
		isOpen: (f) => f.followedCount > 0,
		isDone: (f) => f.fanHasSetHype,
	},
	'share-tier-list': {
		isOpen: (f) => f.followedCount > 0,
		isDone: (f) => f.hasSharedTierList,
	},
	'share-lineup': {
		isOpen: (f) =>
			f.isAuthenticated && (f.lineupCount > 0 || f.lineupCandidateCount > 0),
		isDone: (f) => f.hasSharedLineup,
	},
}

export function isQuestOpen(kind: QuestKind, facts: QuestFacts): boolean {
	return RULES[kind].isOpen(facts)
}

export function isQuestDone(kind: QuestKind, facts: QuestFacts): boolean {
	return RULES[kind].isDone(facts)
}

/** The Quests this fan can do and has not done, highest priority first. */
export function pendingQuests(facts: QuestFacts): QuestKind[] {
	return QUEST_KINDS.filter(
		(kind) => isQuestOpen(kind, facts) && !isQuestDone(kind, facts),
	)
}
