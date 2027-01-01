import type { Page } from './test'

/**
 * The ticket wallet's IndexedDB (`src/adapter/storage/wallet-storage.ts`),
 * seeded and read from a same-origin page.
 */

const STORES = ['device-key', 'ticket-snapshot', 'stamped-tickets']

/** Save a tickets list that carries the fan's name and phone number. */
export function seedSavedTickets(
	page: Page,
	personalDetails: { fullName: string; phoneNumber: string },
): Promise<void> {
	return page.evaluate(
		({ stores, personalDetails }) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('wallet', 2)
				open.onupgradeneeded = () => {
					for (const name of stores) open.result.createObjectStore(name)
				}
				open.onerror = () => reject(open.error)
				open.onsuccess = () => {
					const db = open.result
					const tx = db.transaction('ticket-snapshot', 'readwrite')
					tx.objectStore('ticket-snapshot').put(
						{
							groups: [],
							listings: [],
							saveTime: new Date(),
							personalDetails,
						},
						'current',
					)
					tx.oncomplete = () => {
						db.close()
						resolve()
					}
					tx.onerror = () => reject(tx.error)
				}
			}),
		{ stores: STORES, personalDetails },
	)
}

/** How many records the wallet holds, over all of its stores. */
export function savedTicketRecords(page: Page): Promise<number> {
	return page.evaluate(
		(stores) =>
			new Promise<number>((resolve, reject) => {
				const open = indexedDB.open('wallet', 2)
				open.onupgradeneeded = () => {
					for (const name of stores) open.result.createObjectStore(name)
				}
				open.onerror = () => reject(open.error)
				open.onsuccess = () => {
					const db = open.result
					const tx = db.transaction(stores, 'readonly')
					const counts = stores.map((name) => tx.objectStore(name).count())
					tx.oncomplete = () => {
						db.close()
						resolve(counts.reduce((sum, c) => sum + c.result, 0))
					}
					tx.onerror = () => reject(tx.error)
				}
			}),
		STORES,
	)
}
