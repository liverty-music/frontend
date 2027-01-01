import { INode, Registration } from 'aurelia'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'

import { createTestContainer } from '../../../test/helpers/create-container'
import { QUEST_KINDS, type QuestKind } from '../../entities/quest'
import ja from '../../locales/ja/translation.json'
import { QuestTicketDialog } from './quest-ticket-dialog'

/** The table of the scenario: hook, text, button, message when done. */
const TEXTS: Record<QuestKind, [string, string, string, string]> = {
	follow: [
		'好きな／アーティストを／フォローしよう！',
		'フォローして通知をオンにすると、新着ライブをお知らせするよ',
		'アーティストを探す',
		'次は行きたいライブを探してみよう！',
	],
	'sign-up': [
		'会員証を／つくろう！',
		'メールアドレスと Passkey で、あなたの会員証を簡単作成！プッシュ通知も受け取れるよ',
		'Sign Up',
		'次はホーム画面にインストールしよう',
	],
	install: [
		'ホーム画面に／置いてみよう',
		'これでタイムテーブルをいつでも開けるよ。プッシュ通知も受け取れる！',
		'Install',
		'次はプッシュ通知を試してみよう！',
	],
	push: [
		'新着ライブは／プッシュ通知で',
		'フォロー中のアーティストの新着ライブをお知らせするよ！',
		'通知をオンにする',
		'あとは新着ライブを待つだけ',
	],
	journey: [
		'狙うのは／どのライブ？',
		'ライブごとのチケット状況が、申込みから入金までひと目でわかるよ。',
		'ライブを選ぶ',
		'これで見逃さない！',
	],
	hype: [
		'どこまで／会いに行く？',
		'アーティストごとに、通知が届くライブの範囲を決められるよ。',
		'Hype を決める',
		'その距離、会いに行こう。',
	],
	'share-tier-list': [
		'あなたの／Tier表を／シェアしよう',
		'あなただけの遠征 Tier 表を、1枚の画像でシェアできるよ。',
		'Tier 表を見る',
		'SNSで他のユーザーのTier表も探してみよう！',
	],
	'share-lineup': [
		'2027年の／参戦予定は？',
		'行くライブを3つ選ぶと、フェス風のポスターになるよ。',
		'ポスターを作る',
		'SNSの固定ポストに設定するのもオススメ！',
	],
}

describe('QuestTicketDialog texts', () => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Texts of each ticket"
	it.each(QUEST_KINDS)('prints the %s ticket in Japanese', async (kind) => {
		const i18n = i18next.createInstance()
		await i18n.init({ lng: 'ja', resources: { ja: { translation: ja } } })
		const sut = createTestContainer(
			Registration.instance(
				INode,
				document.createElement('quest-ticket-dialog'),
			),
		).invoke(QuestTicketDialog)
		sut.kind = kind

		const [hook, text, button, done] = TEXTS[kind]
		expect(i18n.t(sut.hookKey, { year: 2027 }).replaceAll('\n', '／')).toBe(
			hook,
		)
		expect(i18n.t(sut.textKey)).toBe(text)
		expect(i18n.t(sut.buttonKey)).toBe(button)
		// The key `finish` shows once the ticket is torn.
		expect(i18n.t(`quest.${kind}.done`).replaceAll('\n', '')).toBe(done)
	})
})
