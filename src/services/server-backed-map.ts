/** Gives one key its new value, or undefined to take the key out. */
export type Change<V> = (current: V | undefined) => V | undefined

/** One change the fan made, as {@link ServerBackedMap.start} hands it out. */
export interface Choice<K, V> {
	readonly key: K
	readonly change: Change<V>
	/**
	 * It changes a part of what the key holds (a level) and needs the key to be
	 * there, instead of deciding whether it is (followed, not followed).
	 */
	readonly partial: boolean
}

/** One read of the server's state, as {@link ServerBackedMap.beginRead} hands it out. */
export interface Read<K, V> {
	readonly order: number
	/** The choices accepted since it began, which its answer may lack. */
	readonly accepted: Choice<K, V>[]
}

/**
 * What the server holds, as far as the app can know, together with the fan's
 * choices that the server has not answered yet.
 *
 * Reads and saves overlap, and an answer describes the server at a moment the
 * app cannot tell. So the value is never set: it is derived from the last known
 * server state (`confirmed`) and the unanswered choices (`pending`) on every
 * read. An answer replaces only the first, and a refused choice leaves only the
 * second, so neither undoes anything else.
 *
 * Every choice sets a state (followed, not followed, a level) instead of
 * changing it by an amount: applying one twice changes nothing, so it does not
 * matter whether an answer already has it.
 *
 * It sends and stores nothing. The caller sends choices about one key one after
 * another, so that they are accepted in the order they were started.
 */
export class ServerBackedMap<K, V> {
	/** The last known server state, in the server's order. */
	private confirmed: ReadonlyMap<K, V> = new Map()
	/** The choices without an answer yet, in the order they were made. */
	private readonly pending = new Set<Choice<K, V>>()
	/** The reads without an answer yet. */
	private readonly reads = new Set<Read<K, V>>()
	private begunReads = 0
	/** The `order` of the read `confirmed` comes from. */
	private appliedRead = 0

	/** The server's state with the unanswered choices applied, as a new map. */
	public get value(): Map<K, V> {
		return applied(this.confirmed, this.pending)
	}

	/**
	 * The last known server state without the unanswered choices; undefined until
	 * a first read is answered, when only the accepted choices are known.
	 */
	public get saved(): ReadonlyMap<K, V> | undefined {
		return this.appliedRead > 0 ? this.confirmed : undefined
	}

	/** The fan made a choice: the value has it from now on. */
	public start(
		key: K,
		change: Change<V>,
		{ partial = false }: { partial?: boolean } = {},
	): Choice<K, V> {
		const choice = { key, change, partial }
		this.pending.add(choice)
		return choice
	}

	/** The server accepted the choice. */
	public accept(choice: Choice<K, V>): void {
		this.pending.delete(choice)
		this.confirmed = applied(this.confirmed, [choice])
		for (const read of this.reads) read.accepted.push(choice)
	}

	/**
	 * The server refused the choice: the value is as if it was never made. When
	 * the key is not there without it, the partial choices made on top of it have
	 * nothing left to change and go with it.
	 */
	public refuse(choice: Choice<K, V>): void {
		const later = this.laterThan(choice)
		this.pending.delete(choice)
		if (choice.partial || this.confirmed.has(choice.key)) return
		for (const other of later) {
			if (!other.partial) return
			this.pending.delete(other)
		}
	}

	/** Whether the choice still waits for its answer. */
	public isPending(choice: Choice<K, V>): boolean {
		return this.pending.has(choice)
	}

	/**
	 * Whether the fan has made a later choice that makes this one's outcome
	 * irrelevant. A level picked for an artist whose follow is being saved does
	 * not replace the follow: it depends on it.
	 */
	public isReplaced(choice: Choice<K, V>): boolean {
		return this.laterThan(choice).some(
			(other) => choice.partial || !other.partial,
		)
	}

	/** The unanswered choices about the same key made after this one. */
	private laterThan(choice: Choice<K, V>): Choice<K, V>[] {
		const pending = [...this.pending]
		return pending
			.slice(pending.indexOf(choice) + 1)
			.filter((other) => other.key === choice.key)
	}

	/** Call it before the request is sent. */
	public beginRead(): Read<K, V> {
		const read = { order: ++this.begunReads, accepted: [] }
		this.reads.add(read)
		return read
	}

	/**
	 * The read is answered. An answer to a read that began before the one now in
	 * place is dropped: it cannot be newer.
	 */
	public answerRead(read: Read<K, V>, answer: ReadonlyMap<K, V>): void {
		this.reads.delete(read)
		if (read.order < this.appliedRead) return
		this.appliedRead = read.order
		this.confirmed = applied(answer, read.accepted)
	}

	/** The read ended without an answer. */
	public failRead(read: Read<K, V>): void {
		this.reads.delete(read)
	}
}

function applied<K, V>(
	state: ReadonlyMap<K, V>,
	choices: Iterable<Choice<K, V>>,
): Map<K, V> {
	const next = new Map(state)
	for (const { key, change } of choices) {
		const value = change(next.get(key))
		if (value === undefined) next.delete(key)
		else next.set(key, value)
	}
	return next
}
