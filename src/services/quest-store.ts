import { DI, IEventAggregator, observable, resolve } from 'aurelia'

import {
	clearFoundQuests,
	loadDeclinedPlaces,
	loadDeclinedQuests,
	loadFoundQuests,
	loadOpenedQuests,
	loadQuestPlaces,
	loadSharedQuests,
	loadShownQuests,
	type QuestFinding,
	saveDeclinedPlaces,
	saveDeclinedQuests,
	saveFoundQuests,
	saveOpenedQuests,
	saveQuestPlaces,
	saveSharedQuests,
	saveShownQuests,
} from '../adapter/storage/quest-storage'
import type { QuestKind } from '../entities/quest'
import type { Place } from '../entities/quest-places'
import { SignedOut } from './events/signed-out'
import { UserLoaded } from './events/user-loaded'

export const IQuestStore = DI.createInterface<IQuestStore>('IQuestStore', (x) =>
	x.singleton(QuestStore),
)

export interface IQuestStore extends QuestStore {}

/** A Quest that became done since the Timetable found it open. */
export interface CompletedQuest {
	kind: QuestKind
	/** The fan opened its ticket in between. */
	ticketOpened: boolean
}

/**
 * What the fan has done with the quest tickets: the shares pressed on this
 * device, and for this session the declined and opened Quests, the ones already
 * shown and the places of the tickets. Sets are replaced, never mutated, so
 * observers fire.
 */
export class QuestStore {
	@observable public shared: ReadonlySet<QuestKind> = loadSharedQuests()
	@observable public declined: ReadonlySet<QuestKind> = loadDeclinedQuests()
	/** The Quests whose ticket the fan opened and did not decline, to be stamped. */
	public opened: ReadonlySet<QuestKind> = loadOpenedQuests()
	private shown: ReadonlySet<QuestKind> = loadShownQuests()
	/** Where the tickets stand, whichever Quests take the places. */
	public places: readonly Place[] = loadQuestPlaces()
	/** The places of the declined tickets: their lanes stay empty. */
	public declinedPlaces: readonly Place[] = loadDeclinedPlaces()

	constructor() {
		// The session's record is the fan's; the shares are the device's.
		const ea = resolve(IEventAggregator)
		ea.subscribe(SignedOut, () => this.clearSession())
		ea.subscribe(UserLoaded, (event) => {
			if (event.isNewAccount) this.keepSignUp()
		})
	}

	/**
	 * Notes what the Timetable finds of the Quests, and returns those that became
	 * done since it found them open, each once: a Quest that is done stays so in
	 * the record, also when the fan undoes it. The record belongs to one guest or
	 * one signed-in fan. What was found for a guest says nothing about the
	 * account they sign in to, so it is dropped then.
	 *
	 * The record is read again each time: another window may have reported a Quest.
	 */
	public find(
		isAuthenticated: boolean,
		found: ReadonlyMap<QuestKind, 'open' | 'done'>,
	): CompletedQuest[] {
		const record = loadFoundQuests()
		const before =
			record?.isAuthenticated === isAuthenticated
				? record.findings
				: new Map<QuestKind, QuestFinding>()
		const findings = new Map(before)
		const completed: CompletedQuest[] = []
		for (const [kind, now] of found) {
			const last = before.get(kind)
			if (last === 'done') continue
			if (now === 'open') {
				if (!last) findings.set(kind, 'open')
				continue
			}
			findings.set(kind, 'done')
			if (last) completed.push({ kind, ticketOpened: last === 'opened' })
		}
		// Saved before the caller reports, so that no Quest is reported twice.
		saveFoundQuests({ isAuthenticated, findings })
		return completed
	}

	/** The fan opened the ticket of a Quest the Timetable found open. */
	public noteTicketOpened(kind: QuestKind): void {
		const record = loadFoundQuests()
		if (record?.findings.get(kind) !== 'open') return
		saveFoundQuests({
			...record,
			findings: new Map(record.findings).set(kind, 'opened'),
		})
	}

	/**
	 * The guest created an account: of what was found for them, only the sign-up
	 * Quest goes on, and the Timetable finds it done. Signing in to an existing
	 * account completes nothing.
	 */
	private keepSignUp(): void {
		const record = loadFoundQuests()
		const signUp = record?.findings.get('sign-up')
		if (!record || record.isAuthenticated || !signUp) return
		saveFoundQuests({
			isAuthenticated: true,
			findings: new Map([['sign-up', signUp]]),
		})
	}

	/** The fan pressed the share action of the Quest's image. */
	public recordShare(kind: 'share-tier-list' | 'share-lineup'): void {
		// Read again: another window of this device may have recorded a share.
		this.shared = new Set([...loadSharedQuests(), ...this.shared, kind])
		saveSharedQuests(this.shared)
	}

	public open(kind: QuestKind): void {
		this.opened = new Set([...this.opened, kind])
		saveOpenedQuests(this.opened)
	}

	/** The Quest's stamp is starting, so it plays once. */
	public forgetOpened(kind: QuestKind): void {
		const next = new Set(this.opened)
		next.delete(kind)
		this.opened = next
		saveOpenedQuests(next)
	}

	/** Not shown again this session, and its lane stays empty. */
	public decline(kind: QuestKind, place?: Place): void {
		this.forgetOpened(kind)
		this.declined = new Set([...this.declined, kind])
		saveDeclinedQuests(this.declined)
		if (!place) return
		this.declinedPlaces = [...this.declinedPlaces, place]
		saveDeclinedPlaces(this.declinedPlaces)
	}

	public keepPlaces(places: readonly Place[]): void {
		this.places = places
		saveQuestPlaces(places)
	}

	/** True the first time the Quest's ticket is shown in this session. */
	public markShown(kind: QuestKind): boolean {
		if (this.shown.has(kind)) return false
		this.shown = new Set([...this.shown, kind])
		saveShownQuests(this.shown)
		return true
	}

	private clearSession(): void {
		this.declined = new Set()
		this.opened = new Set()
		this.shown = new Set()
		this.places = []
		this.declinedPlaces = []
		saveDeclinedQuests(this.declined)
		saveOpenedQuests(this.opened)
		saveShownQuests(this.shown)
		saveQuestPlaces(this.places)
		saveDeclinedPlaces(this.declinedPlaces)
		clearFoundQuests()
	}
}
