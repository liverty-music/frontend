import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

/**
 * A view's markup, parsed so that nesting can be asked about. Wrapped in a
 * template because not every view has a root one.
 */
const template = (file: string) => {
	const host = document.createElement('template')
	host.innerHTML = read(file)
	return host.content
}

describe('a bottom sheet draws its actions with the shared stack', () => {
	for (const [file, action] of [
		[
			'src/components/artist-filter-bar/artist-filter-bar.html',
			'[click\\.trigger="confirmSelection()"]',
		],
		[
			'src/routes/settings/settings-route.html',
			'.settings-personal-details-save',
		],
		[
			'src/routes/passkeys/passkeys-route.html',
			'[data-testid="passkeys-confirm-remove"]',
		],
	]) {
		it(file, () => {
			// @spec components/infrastructure/fan/web/global/ui-primitives "A sheet's actions are stacked at its full width"
			const button = template(file).querySelector(action)
			expect(button?.parentElement?.className).toContain('sheet-actions')
		})
	}
})

describe('the sign-in return pages', () => {
	for (const file of [
		'src/routes/sign-in-callback/sign-in-callback-route.css',
		'src/routes/passkeys-callback/passkeys-callback-route.css',
	]) {
		it(`${file} keeps the 16px page gutter`, () => {
			// @spec components/infrastructure/fan/web/global/ui-primitives "A page on a phone"
			expect(read(file)).toContain('padding-inline: var(--space-s);')
		})
	}
})

describe('reduced motion', () => {
	it('is read from IAnimationPreference, not from the media query', () => {
		expect(read('src/components/tear-ticket/tear-ticket.ts')).not.toContain(
			'matchMedia',
		)
	})
})
