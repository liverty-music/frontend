import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'

import { deleteAbandonedSyncQueue } from './abandoned-sync-queue'

const QUEUE_DATABASE = 'workbox-background-sync'

async function keepDatabase(factory: IDBFactory, name: string): Promise<void> {
	const open = factory.open(name)
	await new Promise<void>((resolve, reject) => {
		open.onsuccess = () => {
			open.result.close()
			resolve()
		}
		open.onerror = () => reject(open.error)
	})
}

const namesIn = async (factory: IDBFactory) =>
	(await factory.databases()).map((database) => database.name)

describe('deleteAbandonedSyncQueue', () => {
	// The worker is kept alive until this resolves, so the database must be gone
	// by then.
	it('resolves once the queue of earlier releases is gone', async () => {
		const factory = new IDBFactory()
		await keepDatabase(factory, QUEUE_DATABASE)
		await keepDatabase(factory, 'analytics')

		await deleteAbandonedSyncQueue(factory)

		expect(await namesIn(factory)).toEqual(['analytics'])
	})
})
