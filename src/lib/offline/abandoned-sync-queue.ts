/** Where the worker of earlier releases kept a write to send it again. */
const ABANDONED_SYNC_QUEUE = 'workbox-background-sync'

/**
 * Deletes that database: nothing sends its writes now, and they hold the fan's
 * access token. Resolves when the browser has answered, so that the worker is
 * kept alive until then.
 */
export function deleteAbandonedSyncQueue(
	factory: IDBFactory = indexedDB,
): Promise<void> {
	return new Promise((resolve) => {
		const deletion = factory.deleteDatabase(ABANDONED_SYNC_QUEUE)
		// `blocked`: a connection is still open. The deletion stays queued, and
		// the worker must not hold back the app's requests for it.
		deletion.onsuccess = deletion.onblocked = () => resolve()
		deletion.onerror = () => {
			console.warn('The abandoned sync queue was not deleted', deletion.error)
			resolve()
		}
	})
}
