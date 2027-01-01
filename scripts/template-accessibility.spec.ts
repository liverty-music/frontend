import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'

/**
 * What a screen reader gets from the markup of every app, read from the files
 * alone (OpenSpec `fix-screen-reader-gaps`, design D2 and D3). Browser tests
 * cannot check the list rule: Playwright computes roles from the DOM itself, so
 * it reports a list where Safari's VoiceOver does not.
 */

const entryDocuments = [
	'index.html',
	'admin.html',
	'organizer.html',
	'reception.html',
]

const templates = execFileSync(
	'git',
	[
		'ls-files',
		'-z',
		'--',
		'src/*.html',
		'shared/*.html',
		'admin/*.html',
		'organizer/*.html',
		'reception/*.html',
	],
	{ encoding: 'utf8' },
)
	.split('\0')
	.filter((file) => file !== '')

const parse = (file: string) =>
	new JSDOM(readFileSync(file, 'utf8'), { includeNodeLocations: true })

/** Every node under `root`, template contents included. */
function* nodesOf(root: Node): Generator<Node> {
	for (const child of root.childNodes) {
		yield child
		if (child.nodeName === 'TEMPLATE') {
			yield* nodesOf((child as HTMLTemplateElement).content)
		} else {
			yield* nodesOf(child)
		}
	}
}

/** The element that holds `node` in the source, across template contents. */
function parentOf(
	node: Node,
	hosts: Map<Node, HTMLTemplateElement>,
): Element | null {
	const parent = node.parentNode
	if (parent === null) return null
	if (parent.nodeType === 1) return parent as Element
	return hosts.get(parent) ?? null
}

function listsWithoutRole(file: string): string[] {
	const dom = parse(file)
	const nodes = [...nodesOf(dom.window.document)]
	const hosts = new Map<Node, HTMLTemplateElement>()
	for (const node of nodes) {
		if (node.nodeName === 'TEMPLATE') {
			const template = node as HTMLTemplateElement
			hosts.set(template.content, template)
		}
	}
	const inNavigation = (element: Element): boolean => {
		for (let at = parentOf(element, hosts); at; at = parentOf(at, hosts)) {
			if (at.localName === 'nav' || at.getAttribute('role') === 'navigation') {
				return true
			}
		}
		return false
	}
	return nodes
		.filter((node) => node.nodeName === 'UL' || node.nodeName === 'OL')
		.map((node) => node as Element)
		.filter((list) => !list.hasAttribute('role') && !inNavigation(list))
		.map(
			(list) =>
				`${file}:${dom.nodeLocation(list)?.startLine} <${list.localName}>`,
		)
}

/**
 * Attributes whose value a fan or a member reads or hears. Each one is written
 * with `t`, `.bind` or `${…}`, never as a literal.
 */
const readAttributes = new Set([
	'aria-label',
	'aria-description',
	'aria-roledescription',
	'aria-placeholder',
	'aria-valuetext',
	'title',
	'placeholder',
	'alt',
	'heading',
	'label',
	'message',
	'close-label',
])

/** Text that stays as written in every language. */
const brandTexts = new Set([
	'Liverty Music',
	// The printed back of a quest ticket
	'LIVERTY',
	'MUSIC',
	// The stamp on a done quest ticket
	'Nice!',
	// Hype tier names
	'Watch',
	'Home',
	'Nearby',
	'Away',
	// The lettering on Welcome's waiting picture; its button has a translated name
	'Tap to play',
	// The browser handoff gate's lettering
	'Welcome to',
	'Your Greatest',
	'Live Experience!!',
	// The lettering printed on the drawn tickets
	'LIVERTY MUSIC',
	'ADMIT ONE',
	'ADMITTED',
	'Interest!',
	'LIVE',
])

/** Whether every word of `text`, parts split by `·`, is a brand string. */
const isBrand = (text: string) =>
	text
		.split('·')
		.map((part) => part.trim())
		.filter((part) => /\p{L}/u.test(part))
		.every((part) => brandTexts.has(part))

const japanese = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/

/** `value` without its `${…}` interpolations, braces inside them included. */
function outsideInterpolations(value: string): string {
	let out = ''
	let depth = 0
	for (let i = 0; i < value.length; i++) {
		if (depth === 0) {
			if (value.startsWith('${', i)) {
				depth = 1
				i++
			} else {
				out += value[i]
			}
		} else if (value[i] === '{') {
			depth++
		} else if (value[i] === '}') {
			depth--
		}
	}
	return out
}

function literalsInMarkup(file: string): string[] {
	const dom = parse(file)
	const found: string[] = []
	for (const node of nodesOf(dom.window.document)) {
		const at = () => `${file}:${dom.nodeLocation(node)?.startLine}`
		if (node.nodeType === 1) {
			const element = node as Element
			for (const { name, value } of element.attributes) {
				const literal = outsideInterpolations(value).trim()
				if (literal === '') continue
				if (readAttributes.has(name) || japanese.test(literal)) {
					found.push(`${at()} ${name}="${value}"`)
				}
			}
		} else if (node.nodeType === 3) {
			const host = node.parentNode?.nodeName
			if (host === 'STYLE' || host === 'SCRIPT') continue
			const text = outsideInterpolations(node.textContent ?? '')
				.replace(/\s+/g, ' ')
				.trim()
			if (!isBrand(text)) {
				found.push(`${at()} text "${text}"`)
			}
		}
	}
	return found
}

describe('lists are read as lists', () => {
	// @spec components/infrastructure/fan/web/global/app-shell "A list that shows no bullets"
	// @spec components/infrastructure/fan/web/global/app-shell "Filter sheet choices"
	// @spec components/infrastructure/organizer/web/global/organizer-shell "A console list that shows no bullets"
	// @spec components/infrastructure/organizer/web/global/organizer-shell "Steps in the guide"
	// @spec components/infrastructure/organizer/web/route/scanner "Reasons of a refused admission"
	// @spec components/infrastructure/organizer/web/route/scanner "Steps in the reception guide"
	// @spec components/infrastructure/admin/web/global/app-shell "A list that shows no bullets"
	it('every list outside a navigation landmark declares its role', () => {
		const offenders = [...entryDocuments, ...templates].flatMap(
			listsWithoutRole,
		)

		expect(
			offenders,
			'Safari reads a list without markers as a plain group: add role="list" ' +
				`(${offenders.length} lists):\n${offenders.join('\n')}`,
		).toEqual([])
	})
})

describe('fan and organizer text comes from the translation catalogs', () => {
	const translated = templates.filter(
		(file) =>
			/^(src|organizer|shared)\//.test(file) &&
			file !== 'organizer/guide/guide.html',
	)

	// @spec components/infrastructure/fan/web/global/i18n "Timetable lanes"
	// @spec components/infrastructure/fan/web/global/i18n "Japanese artist bubble field"
	// @spec components/infrastructure/fan/web/global/i18n "My Artists edit bar"
	// @spec components/infrastructure/fan/web/global/i18n "English filter sheet"
	// @spec components/infrastructure/fan/web/global/i18n "Language choice on Welcome"
	it('no template writes a name or a text into the markup', () => {
		const offenders = translated.flatMap(literalsInMarkup)

		expect(
			offenders,
			'These are read in one language whatever language is shown: translate ' +
				'them with t, or add a brand string to brandTexts:\n' +
				offenders.join('\n'),
		).toEqual([])
	})
})

// The entry documents render before any script has chosen a language, so their
// start-up indicators are in the language the page declares (`lang="ja"`).
describe('start-up indicators are in the declared language', () => {
	const indicator = (file: string, id: string): Element => {
		const { document } = parse(file).window
		expect(document.documentElement.lang).toBe('ja')
		const element = document.getElementById(id)
		if (element === null) throw new Error(`${file} has no #${id}`)
		return element
	}

	// @spec components/infrastructure/fan/web/global/i18n "Returning from sign-in"
	it('names the fan sign-in indicator in Japanese', () => {
		expect(
			indicator('index.html', 'callback-loading').getAttribute('aria-label'),
		).toBe('読み込み中')
	})

	// @spec components/infrastructure/organizer/web/global/i18n "Console still starting"
	it('writes the console start-up text in Japanese', () => {
		const element = indicator('organizer.html', 'bootstrap-loading')

		expect(element.textContent).toBe('読み込み中…')
		expect(element.hasAttribute('aria-label')).toBe(false)
	})
})
