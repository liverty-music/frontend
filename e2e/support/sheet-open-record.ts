import type { Page } from '@playwright/test'

/**
 * A click on a concert card has, rarely, left the detail sheet closed in CI,
 * and the cause is unknown. This writes each step from the press to the open
 * sheet to the console, which a retained trace keeps, so the next failure shows
 * where it stopped:
 *
 * - no `click` on the card: the press did not reach it;
 * - `click` and no `event-selected`: the card did not handle it;
 * - `event-selected` with no `concert=` in a later record's URL: the route did
 *   not open the sheet;
 * - `toggle` to `closed` after `open`: the sheet opened and closed again.
 *
 * Call it before the first navigation. Remove it once the cause is fixed.
 */
export async function recordSheetOpening(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const describe = (target: EventTarget | null): string => {
			if (!(target instanceof Element)) return String(target)
			const card = target.closest('[data-live-card]')
			if (!card) {
				return `${target.localName}.${[...target.classList].join('.')}`
			}
			const name = card.querySelector('.artist-name')?.textContent?.trim()
			return `card(${name})`
		}
		const record = (event: Event): void => {
			const state =
				'newState' in event ? ` ${(event as ToggleEvent).newState}` : ''
			console.debug(
				`[sheet-open] ${performance.now().toFixed(0)}ms ${event.type}${state}`,
				`on ${describe(event.target)} at ${location.pathname}${location.search}`,
			)
		}
		// Capture on the window sees every step, including `toggle`, which does
		// not bubble, before any handler of the app can stop it.
		for (const type of [
			'pointerdown',
			'pointerup',
			'click',
			'event-selected',
			'toggle',
			'sheet-closed',
			'popstate',
		]) {
			window.addEventListener(type, record, true)
		}
	})
}
