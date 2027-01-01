import { StorageKeys } from '../../constants/storage-keys'
import { QUEST_KINDS, type QuestKind } from '../../entities/quest'
import { LANES, type Seat } from '../../entities/quest-seats'

/*
 * What the quest tickets keep in the browser. Shares stay on the device: a
 * share happens on a device and the server records none. The rest lives for the
 * session (the tab or installed app window) and survives the sign-up redirect.
 * A storage that cannot be read or written (a private window) keeps nothing.
 */

function read(storage: () => Storage, key: string): unknown {
	try {
		const raw = storage().getItem(key)
		return raw ? JSON.parse(raw) : null
	} catch {
		return null
	}
}

function write(storage: () => Storage, key: string, value: unknown): void {
	try {
		storage().setItem(key, JSON.stringify(value))
	} catch {
		// Nothing to keep on this device.
	}
}

function kindsOf(value: unknown): Set<QuestKind> {
	return new Set(
		Array.isArray(value) ? QUEST_KINDS.filter((k) => value.includes(k)) : [],
	)
}

const device = (): Storage => localStorage
const session = (): Storage => sessionStorage

/** The share Quests whose share action the fan pressed on this device. */
export function loadSharedQuests(): Set<QuestKind> {
	return kindsOf(read(device, StorageKeys.questShared))
}

export function saveSharedQuests(kinds: ReadonlySet<QuestKind>): void {
	write(device, StorageKeys.questShared, [...kinds])
}

export function loadDeclinedQuests(): Set<QuestKind> {
	return kindsOf(read(session, StorageKeys.questDeclined))
}

export function saveDeclinedQuests(kinds: ReadonlySet<QuestKind>): void {
	write(session, StorageKeys.questDeclined, [...kinds])
}

export function loadOpenedQuests(): Set<QuestKind> {
	return kindsOf(read(session, StorageKeys.questOpened))
}

export function saveOpenedQuests(kinds: ReadonlySet<QuestKind>): void {
	write(session, StorageKeys.questOpened, [...kinds])
}

export function loadShownQuests(): Set<QuestKind> {
	return kindsOf(read(session, StorageKeys.questShown))
}

export function saveShownQuests(kinds: ReadonlySet<QuestKind>): void {
	write(session, StorageKeys.questShown, [...kinds])
}

export function loadQuestSeats(): Map<QuestKind, Seat> {
	const value = read(session, StorageKeys.questSeats)
	const seats = new Map<QuestKind, Seat>()
	if (typeof value !== 'object' || value === null) return seats
	for (const kind of QUEST_KINDS) {
		const seat = (value as Record<string, Partial<Seat> | undefined>)[kind]
		if (
			typeof seat?.dateKey === 'string' &&
			seat.lane !== undefined &&
			LANES.includes(seat.lane)
		) {
			seats.set(kind, { dateKey: seat.dateKey, lane: seat.lane })
		}
	}
	return seats
}

export function saveQuestSeats(seats: ReadonlyMap<QuestKind, Seat>): void {
	write(session, StorageKeys.questSeats, Object.fromEntries(seats))
}
