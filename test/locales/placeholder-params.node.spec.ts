import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * A text with a `{{placeholder}}` needs its values: an element that names such
 * a key with a plain `t="…"` and no `t-params.bind` shows the braces to the
 * user (the upgrade button read "{{tier}} にする").
 */
const APPS = [
	{ templates: ['src', 'shared'], locales: 'src/locales' },
	{ templates: ['organizer', 'shared'], locales: 'organizer/locales' },
]

type Messages = { [key: string]: string | Messages }

function keysWithPlaceholders(messages: Messages, prefix = ''): string[] {
	return Object.entries(messages).flatMap(([name, value]) => {
		const key = `${prefix}${name}`
		if (typeof value !== 'string') {
			return keysWithPlaceholders(value, `${key}.`)
		}
		return value.includes('{{') ? [key] : []
	})
}

function templatesUnder(dir: string): string[] {
	return readdirSync(dir, { recursive: true, encoding: 'utf8' })
		.filter((file) => file.endsWith('.html'))
		.map((file) => join(dir, file))
}

/** A start tag, whose quoted attribute values may contain `>`. */
const START_TAG = /<[a-zA-Z](?:"[^"]*"|'[^']*'|[^<>"'])*>/g
const STATIC_KEY = /\st="([^"]+)"/

describe('texts with placeholders', () => {
	for (const app of APPS) {
		for (const language of ['ja', 'en']) {
			it(`get their values in every template (${app.locales}, ${language})`, () => {
				const messages = JSON.parse(
					readFileSync(join(app.locales, language, 'translation.json'), 'utf8'),
				) as Messages
				const needValues = new Set(keysWithPlaceholders(messages))

				const missing = app.templates.flatMap(templatesUnder).flatMap((file) =>
					[...readFileSync(file, 'utf8').matchAll(START_TAG)].flatMap(
						([tag]) => {
							const keys = STATIC_KEY.exec(tag)?.[1].split(';') ?? []
							if (tag.includes('t-params.bind')) return []
							return keys
								.map((key) => key.trim().replace(/^\[[^\]]*\]/, ''))
								.filter((key) => needValues.has(key))
								.map((key) => `${file}: ${key}`)
						},
					),
				)

				expect(missing).toEqual([])
			})
		}
	}
})
