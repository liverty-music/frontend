import { DI, IEventAggregator, observable, resolve } from 'aurelia'

import {
	loadDeclinedQuests,
	loadOpenedQuests,
	loadQuestSeats,
	loadSharedQuests,
	loadShownQuests,
	saveDeclinedQuests,
	saveOpenedQuests,
	saveQuestSeats,
	saveSharedQuests,
	saveShownQuests,
} from '../adapter/storage/quest-storage'
import type { QuestKind } from '../entities/quest'
import type { Seat } from '../entities/quest-seats'
import { SignedOut } from './events/signed-out'

export const IQuestStore = DI.createInterface<IQuestStore>('IQuestStore', (x) =>
	x.singleton(QuestStore),
)

export interface IQuestStore extends QuestStore {}

/**
 * What the fan has done with the quest tickets: the shares pressed on this
 * device, and for this session the declined and opened Quests, the ones already
 * shown and the seat of each ticket. Sets are replaced, never mutated, so
 * observers fire.
 */
export class QuestStore {
	@observable public shared: ReadonlySet<QuestKind> = loadSharedQuests()
	@observable public declined: ReadonlySet<QuestKind> = loadDeclinedQuests()
	/** The Quests whose ticket the fan opened and did not decline, to be stamped. */
	public opened: ReadonlySet<QuestKind> = loadOpenedQuests()
	private shown: ReadonlySet<QuestKind> = loadShownQuests()
	public seats: ReadonlyMap<QuestKind, Seat> = loadQuestSeats()

	constructor() {
		// The session's record is the fan's; the shares are the device's.
		resolve(IEventAggregator).subscribe(SignedOut, () => this.clearSession())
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
	public decline(kind: QuestKind): void {
		this.forgetOpened(kind)
		this.declined = new Set([...this.declined, kind])
		saveDeclinedQuests(this.declined)
	}

	/** The seats of the declined tickets. */
	public get declinedSeats(): Seat[] {
		return [...this.declined].flatMap((kind) => this.seats.get(kind) ?? [])
	}

	/** Keeps these seats; a Quest not among them holds on to the one it had. */
	public keepSeats(seats: ReadonlyMap<QuestKind, Seat>): void {
		this.seats = new Map([...this.seats, ...seats])
		saveQuestSeats(this.seats)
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
		this.seats = new Map()
		saveDeclinedQuests(this.declined)
		saveOpenedQuests(this.opened)
		saveShownQuests(this.shown)
		saveQuestSeats(this.seats)
	}
}
