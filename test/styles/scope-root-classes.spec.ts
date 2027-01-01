import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * A stylesheet imported by a template is loaded once and applies to the whole
 * document from then on. One scoped to a bare class therefore restyles every
 * element with that class, on any screen: `.prompt-card-row`, once in the Timetable's
 * grid moved My Artists' prompt card out of its table. So when one template
 * uses such a class with its stylesheet, a template that uses the same class
 * without importing it is a collision: import the stylesheet (the block is
 * shared), or scope it to its component.
 *
 * Stylesheets under `styles/` directories are the shared blocks and are left out.
 */

const root = resolve(import.meta.dirname, '../..')

function walk(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
	)
}

const files = ['src', 'shared', 'organizer', 'reception'].flatMap((d) =>
	walk(join(root, d)),
)
const templates = files.filter((f) => f.endsWith('.html'))
/** `text` without its `open` … `close` comments, cut without a regex. */
function uncommented(text: string, open: string, close: string): string {
	return text
		.split(open)
		.map((part, i) =>
			i === 0 ? part : part.slice(part.indexOf(close) + close.length),
		)
		.join('')
}
const read = (f: string) => {
	const text = readFileSync(f, 'utf8')
	return f.endsWith('.html')
		? uncommented(text, '<!--', '-->')
		: uncommented(text, '/*', '*/')
}

/**
 * The classes a stylesheet's unbounded `@scope (.a, .b)` rules start at, each
 * with the attributes its root also asks for (`.a[data-x]`): an element
 * without them is not reached.
 */
function scopeRoots(css: string): { name: string; attributes: string[] }[] {
	return [...css.matchAll(/@scope\s*\(\s*(\.[^){]*)\)/g)].flatMap((m) =>
		[...m[1].matchAll(/(?:^|,)\s*\.([\w-]+)((?:\[[^\]]*\])*)/g)].map((c) => ({
			name: c[1],
			attributes: [...c[2].matchAll(/\[([\w-]+)/g)].map((a) => a[1]),
		})),
	)
}

function usesClass(template: string, name: string): boolean {
	return [...template.matchAll(/\bclass="([^"]*)"/g)].some((m) =>
		m[1].split(/\s+/).includes(name),
	)
}

function imports(template: string, sheet: string): boolean {
	return [...read(template).matchAll(/<import\s+from="(\.[^"]+\.css)"/g)].some(
		(m) => resolve(dirname(template), m[1]) === sheet,
	)
}

describe('a component stylesheet scoped to a class', () => {
	it('is imported by every template that uses the class', () => {
		const collisions = files
			.filter((f) => f.endsWith('.css') && !f.includes('/styles/'))
			.flatMap((sheet) =>
				scopeRoots(read(sheet)).flatMap(({ name, attributes }) => {
					const users = templates.filter((t) => usesClass(read(t), name))
					if (!users.some((t) => imports(t, sheet))) return []
					return (
						users
							// The importing template may set the attributes at run time
							// (`guide-target`); another is reached only if it writes them.
							.filter(
								(t) =>
									!imports(t, sheet) &&
									attributes.every((a) => read(t).includes(a)),
							)
							.map(
								(t) =>
									`.${name}: ${relative(root, sheet)} -> ${relative(root, t)}`,
							)
					)
				}),
			)

		expect(collisions).toEqual([])
	})
})
