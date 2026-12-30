/**
 * Runs the calls about one key one after another, in the order they were
 * handed in, and calls about different keys side by side. Two calls about the
 * same thing that are under way together may reach the server in either order.
 */
export class KeyedQueue<K> {
	/** The end of each key's last call; absent when the key has none. */
	private readonly tails = new Map<K, Promise<void>>()

	/** Starts `call` at once when nothing about `key` is under way. */
	public run<T>(key: K, call: () => Promise<T>): Promise<T> {
		const before = this.tails.get(key)
		const running = before ? before.then(call) : call()
		// The next call waits for this one's end, whichever way it ends.
		const tail: Promise<void> = running.then(
			() => this.end(key, tail),
			() => this.end(key, tail),
		)
		this.tails.set(key, tail)
		return running
	}

	private end(key: K, tail: Promise<void>): void {
		if (this.tails.get(key) === tail) this.tails.delete(key)
	}
}
