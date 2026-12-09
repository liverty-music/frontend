import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(__dirname, '../../src')
const ROOT_FONT_PX = 16

/**
 * The custom properties a set of the app's stylesheets declare, by name,
 * as written (the first declaration of each wins). Paths are under `src/`.
 */
export function customProperties(...files: string[]): Map<string, string> {
	const props = new Map<string, string>()
	for (const file of files) {
		const css = readFileSync(join(SRC, file), 'utf8').replace(
			/\/\*[\s\S]*?\*\//g,
			'',
		)
		for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
			if (!props.has(m[1])) props.set(m[1], m[2].trim())
		}
	}
	return props
}

/**
 * A length a stylesheet sets, in px: `var()` references resolved from
 * `props`, `calc()` evaluated, `rem` at 16 px. Throws on anything else, so a
 * value the stylesheet changes into a form this cannot read fails the test
 * instead of reading as 0.
 */
export function cssLength(name: string, props: Map<string, string>): number {
	const value = props.get(name)
	if (value === undefined) throw new Error(`${name} is not set`)
	const expr = value.replace(/var\((--[\w-]+)\)/g, (_, ref: string) =>
		String(cssLength(ref, props)),
	)
	return evaluate(expr, name)
}

function evaluate(expr: string, name: string): number {
	const tokens =
		expr.replace(/calc\(/g, '(').match(/\d*\.?\d+(?:px|rem)?|[-+*/()]/g) ?? []
	let at = 0
	const fail = () => {
		throw new Error(`${name}: cannot read "${expr}"`)
	}
	const primary = (): number => {
		const token = tokens[at++]
		if (token === '(') {
			const v = sum()
			if (tokens[at++] !== ')') fail()
			return v
		}
		if (token === '-') return -primary()
		if (token === undefined || !/^\d*\.?\d+/.test(token)) return fail()
		const n = Number.parseFloat(token)
		return token.endsWith('rem') ? n * ROOT_FONT_PX : n
	}
	const product = (): number => {
		let v = primary()
		while (tokens[at] === '*' || tokens[at] === '/') {
			const op = tokens[at++]
			const r = primary()
			v = op === '*' ? v * r : v / r
		}
		return v
	}
	const sum = (): number => {
		let v = product()
		while (tokens[at] === '+' || tokens[at] === '-') {
			const op = tokens[at++]
			const r = product()
			v = op === '+' ? v + r : v - r
		}
		return v
	}
	const v = sum()
	if (at !== tokens.length) fail()
	return v
}
