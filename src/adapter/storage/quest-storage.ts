import { StorageKeys } from '../../constants/storage-keys'
import { QUEST_KINDS, type QuestKind } from '../../entities/quest'
import { LANES, type Place } from '../../entities/quest-places'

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

/**
 * What the Timetable last found of a Quest: open and not done, the same with its
 * ticket opened since, or done.
 */
export type QuestFinding = 'open' | 'opened' | 'done'

const FINDINGS: readonly unknown[] = ['open', 'opened', 'done']

/** The findings of one guest or one signed-in fan on this device. */
export interface FoundQuests {
	isAuthenticated: boolean
	findings: ReadonlyMap<QuestKind, QuestFinding>
}

/** Null when the Timetable found nothing yet, or the record cannot be read. */
export function loadFoundQuests(): FoundQuests | null {
	const value = read(device, StorageKeys.questFound) as {
		isAuthenticated?: unknown
		findings?: Record<string, unknown> | null
	} | null
	if (
		typeof value?.isAuthenticated !== 'boolean' ||
		typeof value.findings !== 'object'
	)
		return null
	const { findings } = value
	return {
		isAuthenticated: value.isAuthenticated,
		findings: new Map(
			QUEST_KINDS.flatMap((kind) => {
				const finding = findings?.[kind]
				return FINDINGS.includes(finding)
					? [[kind, finding as QuestFinding] as const]
					: []
			}),
		),
	}
}

export function saveFoundQuests({
	isAuthenticated,
	findings,
}: FoundQuests): void {
	write(device, StorageKeys.questFound, {
		isAuthenticated,
		findings: Object.fromEntries(findings),
	})
}

export function clearFoundQuests(): void {
	try {
		localStorage.removeItem(StorageKeys.questFound)
	} catch {
		// Nothing is kept on this device.
	}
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

function placesOf(value: unknown): Place[] {
	if (!Array.isArray(value)) return []
	return value.flatMap((place: Partial<Place> | null) =>
		typeof place?.dateKey === 'string' &&
		place.lane !== undefined &&
		LANES.includes(place.lane)
			? [{ dateKey: place.dateKey, lane: place.lane }]
			: [],
	)
}

export function loadQuestPlaces(): Place[] {
	return placesOf(read(session, StorageKeys.questPlaces))
}

export function saveQuestPlaces(places: readonly Place[]): void {
	write(session, StorageKeys.questPlaces, places)
}

export function loadDeclinedPlaces(): Place[] {
	return placesOf(read(session, StorageKeys.questDeclinedPlaces))
}

export function saveDeclinedPlaces(places: readonly Place[]): void {
	write(session, StorageKeys.questDeclinedPlaces, places)
}
