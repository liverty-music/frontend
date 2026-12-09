import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, '../../src/routes/discovery')
const html = readFileSync(join(DIR, 'discovery-route.html'), 'utf8')
const css = readFileSync(join(DIR, 'discovery-route.css'), 'utf8')
const swapCss = readFileSync(join(DIR, 'discovery-swap.css'), 'utf8')
const searchBarHtml = readFileSync(
	join(DIR, 'discovery-search-bar.html'),
	'utf8',
)
const searchBarCss = readFileSync(join(DIR, 'discovery-search-bar.css'), 'utf8')

/**
 * The rows of the `.discovery-layout` grid that hold content, top to bottom:
 * the first row, `top`, is only the room above the search bar.
 */
function layoutRows(): string[] {
	const block = css.match(/\.discovery-layout \{[\s\S]*?grid-template:([^;]+);/)
	if (!block) throw new Error('discovery-layout grid-template not found')
	return [...block[1].matchAll(/"([\w-]+)"/g)]
		.map((m) => m[1])
		.filter((row) => row !== 'top')
}

describe('Discovery layout', () => {
	// @spec components/infrastructure/fan/web/route/discovery "The progress takes no height from the bubble field"
	// @spec components/infrastructure/fan/web/route/discovery "Default Artists view display"
	it('puts the bubble area directly under the search bar and the progress in the page header', () => {
		expect(layoutRows()).toEqual(['search', 'bubbles'])

		// Rendered into the shell's header slot, outside the layout's grid.
		const progress = html.indexOf('<onboarding-progress')
		expect(progress).toBeGreaterThan(-1)
		expect(progress).toBeLessThan(html.indexOf('<main'))
		expect(html).toMatch(
			/<onboarding-progress\s+if\.bind="showProgress && headerSlot\.element"\s+portal="target\.bind: headerSlot\.element"/,
		)
		// The slot sits in the header before the bell.
		const shell = readFileSync(join(DIR, '../../app-shell.html'), 'utf8')
		const slot = shell.indexOf('ref="headerSlot.element"')
		expect(slot).toBeGreaterThan(shell.indexOf('<page-header'))
		expect(slot).toBeLessThan(shell.indexOf('<notification-bell'))
	})

	// @spec components/infrastructure/fan/web/route/discovery "Bubble area top edge fades gracefully"
	it('fades the bubble area out along its top edge, toward the search bar', () => {
		expect(css).toMatch(
			/\.bubble-area \{[\s\S]*?mask-image: linear-gradient\(to bottom, transparent, black var\(--space-m\)\);/,
		)
		// The search bar is not inside it: the fade is the area's own edge.
		expect(layoutRows()).toEqual(['search', 'bubbles'])
	})

	// @spec components/infrastructure/fan/web/route/discovery "Search bar display"
	it('puts the search bar in the top row', () => {
		expect(layoutRows()[0]).toBe('search')
		expect(html).toMatch(/<discovery-search-bar\s/)
		expect(searchBarCss).toMatch(/\.search-bar \{[\s\S]*?grid-area: search;/)
		expect(searchBarHtml).toMatch(
			/<search class="\[ search-bar \] \[ state-layer \]">/,
		)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Search mode"
	it('hides the swap tile with the bubbles while searching', () => {
		const tile = html.indexOf('<discovery-swap-tile')
		expect(html.lastIndexOf('<main', tile)).toBeGreaterThan(-1)
		expect(html).toMatch(
			/<main [^>]*data-search-mode\.bind="search\.isSearchMode"/,
		)
		expect(swapCss).toMatch(
			/\.discovery-layout\[data-search-mode="true"\] \.swap-tile-slot \{\s*display: none;/,
		)
		expect(css).toMatch(
			/\.discovery-layout\[data-search-mode="true"\] \.bubble-area \{\s*display: none;/,
		)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Left-handed mode"
	it('mirrors the swap tile to the left of the orb in left-handed mode', () => {
		expect(html).toMatch(
			/<discovery-swap-tile[^>]*data-handed\.bind="actionMenu\.handed"/,
		)
		expect(swapCss).toMatch(
			/\.swap-tile-slot \{[\s\S]*?place-self: end start;[\s\S]*?margin-inline-start: calc\(50% \+ var\(--orb-max-r\) \+ var\(--space-s\)\);/,
		)
		expect(swapCss).toMatch(
			/\.swap-tile-slot\[data-handed="left"\] \{\s*justify-self: end;\s*(?:\/\*[^*]*\*\/\s*)?margin-inline: 0 calc\(50% \+ var\(--orb-max-r\) \+ var\(--space-s\)\);/,
		)
	})
})
