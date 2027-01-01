import { globSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { DEVICE_DATA, WRITE_SITES } from '../e2e/support/device-data'
import {
	GUEST_MERGED_RECEIPT_PREFIX,
	StorageKeys,
} from '../src/constants/storage-keys'

/** A call that writes to the device. */
const WRITE =
	/setItem\(|indexedDB\.open\(|factory\.open\(|caches\.open\(|new WebStorageStateStore\(/g

/** Keys main.ts only removes; nothing writes them any more. */
const RETIRED: readonly string[] = [
	StorageKeys.pushOfferDeclines,
	StorageKeys.nearbyFilter,
]

function writeCount(file: string): number {
	return readFileSync(file, 'utf8')
		.split('\n')
		.filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
		.reduce((sum, line) => sum + (line.match(WRITE)?.length ?? 0), 0)
}

describe('what the fan app writes on the device', () => {
	it('is all known to the list of what the end of a session clears or keeps', () => {
		const written = Object.fromEntries(
			globSync(['src/**/*.ts', 'shared/**/*.ts'])
				.map((file) => file.replaceAll('\\', '/'))
				.filter(
					(file) =>
						!/\.(spec|stories)\.ts$/.test(file) &&
						// The adapter over localStorage; its callers are counted.
						file !== 'src/adapter/storage/local-storage.ts',
				)
				.map((file) => [file, writeCount(file)] as const)
				.filter(([, count]) => count > 0),
		)

		// A new or removed write: say in e2e/support/device-data.ts whether the
		// end of a session clears what it writes, then update the count.
		expect(written).toEqual(WRITE_SITES)
	})

	it('names every storage key', () => {
		const named = new Set(DEVICE_DATA.map((d) => d.name))

		const unnamed = [...Object.values(StorageKeys), GUEST_MERGED_RECEIPT_PREFIX]
			.filter((key) => !named.has(key) && !RETIRED.includes(key))
			// The seen guide moments are named by their prefix.
			.filter((key) => !key.startsWith('guide.'))

		expect(unnamed).toEqual([])
	})
})
