import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** The Caddy image a Dockerfile serves its app with. */
export function caddyImageOf(dockerfile: string): string {
	const image = /^FROM (caddy:\S+)$/m.exec(
		readFileSync(resolve(dockerfile), 'utf8'),
	)?.[1]
	if (!image) throw new Error(`No Caddy image in ${dockerfile}`)
	return image
}
