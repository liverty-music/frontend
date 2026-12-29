import { I18N } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { CustomElement } from 'aurelia'

import { nextPaint } from './motion'
import { atWidth } from './viewport'

/** The phone widths a screen is checked at: 320 px up to a large phone. */
export const PHONE_WIDTHS = [320, 360, 375, 412] as const

/**
 * Runs `check` at each phone width in each language, then puts the language
 * back. `host` is any element of the story's app, which holds its translator.
 */
export async function atEveryPhoneWidthAndLanguage(
	host: HTMLElement,
	check: (language: 'ja' | 'en') => Promise<void>,
): Promise<void> {
	const i18n = CustomElement.for(host).container.get(I18N)
	const original = i18n.getLocale()
	try {
		for (const width of PHONE_WIDTHS) {
			for (const language of ['ja', 'en'] as const) {
				await atWidth(width, async () => {
					await i18n.setLocale(language)
					await tasksSettled()
					await nextPaint()
					await check(language)
				})
			}
		}
	} finally {
		await i18n.setLocale(original)
	}
}
