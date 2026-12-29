/**
 * Publishes the built files of a release's image to the asset store, before the
 * release reaches production (`push-image.yaml`).
 *
 * Usage: bun scripts/publish-assets.ts <image>
 * Needs `crane` with read access to the image, and in the environment
 * ASSET_BUCKET and ACCESS_TOKEN (never an argument).
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { extractAssets, publishAssets } from './publish-assets.lib'

function required(name: string): string {
	const value = process.env[name]
	if (!value) throw new Error(`${name} is not set`)
	return value
}

const image = process.argv[2]
if (!image) throw new Error('usage: publish-assets.ts <image>')
const store = {
	api: 'https://storage.googleapis.com',
	bucket: required('ASSET_BUCKET'),
	token: required('ACCESS_TOKEN'),
	origin: 'https://cdn.liverty-music.app',
}

const dir = await mkdtemp(join(tmpdir(), 'built-files-'))
try {
	await extractAssets(image, dir)
	const { created, present } = await publishAssets(
		join(dir, 'srv/assets'),
		store,
	)
	console.log(
		`[publish-assets] ${created} files uploaded, ${present} already there; all loaded from ${store.origin}/assets/`,
	)
} finally {
	await rm(dir, { recursive: true, force: true })
}
