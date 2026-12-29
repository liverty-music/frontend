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
