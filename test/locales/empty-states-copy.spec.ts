import { describe, expect, it } from 'vitest'

import discoveryConcerts from '../../src/components/discovery-concerts/discovery-concerts.html?raw'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import myArtists from '../../src/routes/my-artists/my-artists-route.html?raw'
import notifications from '../../src/routes/notifications/notifications-route.html?raw'
import timetable from '../../src/routes/timetable/timetable-route.html?raw'

const lookup = (catalog: object, key: string): unknown =>
	key
		.split('.')
		.reduce<unknown>(
			(node, part) => (node as Record<string, unknown> | undefined)?.[part],
			catalog,
		)

/** Each empty state: the screen that shows it, the key it reads and the texts. */
const EMPTY_STATES = [
	[
		'Timetable, title',
		timetable,
		'timetable.empty.title',
		'新しいライブが見つかったら、すぐここに並べるね',
		'New shows land here the moment we find them',
	],
	[
		'Timetable, subtitle',
		timetable,
		'timetable.empty.subtitle',
		'フォローを増やすと、タイムテーブルがもっとにぎやかになるよ',
		'Follow more artists and your timetable fills up',
	],
	[
		'Timetable for a guest, title',
		timetable,
		'timetable.guestEmpty.title',
		'タイムテーブル、準備中…',
		'Your timetable is warming up…',
	],
	[
		'Timetable for a guest, subtitle',
		timetable,
		'timetable.guestEmpty.subtitle',
		'好きなアーティストをフォローすると、ここにライブが集まってくるよ',
		'Follow your favourites and their shows gather here',
	],
	[
		'My Artists, title',
		myArtists,
		'myArtists.empty.title',
		'まだ誰もフォローしてないね',
		'No one followed yet',
	],
	[
		'My Artists, subtitle',
		myArtists,
		'myArtists.empty.subtitle',
		'好きなアーティストを探して、ここに並べよう！',
		'Find your favourites and line them up here!',
	],
	[
		'Notifications',
		notifications,
		'notifications.empty',
		'まだ通知はないよ。新しいライブが見つかったらすぐ知らせるね',
		"Nothing yet. We'll ping you the moment a new show turns up",
	],
	[
		'Concerts view, title',
		discoveryConcerts,
		'discoveryConcerts.empty.title',
		'このエリア・期間には、ライブが見つからなかった…',
		'No shows in this area and period…',
	],
	[
		'Concerts view, subtitle',
		discoveryConcerts,
		'discoveryConcerts.empty.subtitle',
		'期間を広げるか、別のエリアで探してみて！',
		'Try a longer period or another area!',
	],
] as const

describe('empty screens speak in the friend voice', () => {
	// @spec components/infrastructure/fan/web/global/i18n "Texts of the empty states"
	it.each(EMPTY_STATES)('%s', (_name, template, key, japanese, english) => {
		// The screen reads this key, plainly or with its own `t.bind`.
		expect(template).toMatch(
			new RegExp(`[\\s"'\\[]${key.replaceAll('.', '\\.')}["'\\]]`),
		)
		expect(lookup(ja, key)).toBe(japanese)
		expect(lookup(en, key)).toBe(english)
	})
})
