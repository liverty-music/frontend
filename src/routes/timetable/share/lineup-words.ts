/** The words of a live lineup image and of the post that carries it. */
import type { I18N } from '@aurelia/i18n'

import type { LineupImage } from './lineup-image'

export function lineupWords(i18n: I18N): LineupImage['text'] {
	return {
		title: [i18n.tr('lineupShare.title1'), i18n.tr('lineupShare.title2')],
		chasing: i18n.tr('lineupShare.chasing'),
		more: (count) => i18n.tr('lineupShare.more', { count }),
	}
}
