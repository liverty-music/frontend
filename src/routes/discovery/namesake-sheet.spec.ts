import { describe, expect, it, vi } from 'vitest'

import type { CatalogArtist } from '../../entities/catalog-artist'

/** The Japanese strings the sheet reads. */
const i18n = {
	getLocale: () => 'ja',
	tr: (key: string, options?: Record<string, unknown>) => {
		switch (key) {
			case 'discovery.namesakes.title':
				return `「${options?.name}」は複数います。フォローするアーティストを選んでください。`
			case 'discovery.namesakes.since':
				return `${options?.year}〜`
			default:
				return key
		}
	},
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return { ...actual, resolve: vi.fn(() => i18n) }
})

const { NamesakeSheet } = await import('./namesake-sheet')

const lisaJP: CatalogArtist = {
	mbid: '85d76093-9865-4605-97fa-8c910929d366',
	name: 'LiSA',
	localName: 'LiSA',
	description: '日本の歌手',
	country: 'JP',
	beginYear: 1987,
}
const lisaBP: CatalogArtist = {
	mbid: '30aeb57f-bb16-47fa-86ca-79fc57b4d12c',
	name: 'LISA',
	localName: 'リサ',
	description: 'BLACKPINKのメンバー',
	country: 'KR',
}

describe('NamesakeSheet', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Two namesakes"
	it('lists each namesake with its Japanese name and a line of description, country and begin year', () => {
		const sut = new NamesakeSheet()

		void sut.ask('Lisa', [lisaJP, lisaBP])

		expect(sut.isOpen).toBe(true)
		expect(sut.heading).toBe(
			'「Lisa」は複数います。フォローするアーティストを選んでください。',
		)
		expect(sut.namesakes).toEqual([lisaJP, lisaBP])
		expect(sut.label(lisaJP)).toBe('LiSA')
		expect(sut.supporting(lisaJP)).toBe('日本の歌手 ・ 日本 ・ 1987〜')
		expect(sut.label(lisaBP)).toBe('リサ')
		expect(sut.supporting(lisaBP)).toBe('BLACKPINKのメンバー ・ 韓国')
	})

	it('falls back to the name and the catalog note when the knowledge base has no Japanese text', () => {
		const sut = new NamesakeSheet()
		const plain: CatalogArtist = {
			mbid: 'x',
			name: 'Lisa',
			disambiguation: 'Italian pop singer',
		}

		expect(sut.label(plain)).toBe('Lisa')
		expect(sut.supporting(plain)).toBe('Italian pop singer')
	})

	it('resolves with the chosen namesake and closes', async () => {
		const sut = new NamesakeSheet()
		const answer = sut.ask('Lisa', [lisaJP, lisaBP])

		sut.choose(lisaBP)

		await expect(answer).resolves.toBe(lisaBP)
		expect(sut.isOpen).toBe(false)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Sheet closed"
	it('resolves with nothing on キャンセル or a dismiss', async () => {
		const sut = new NamesakeSheet()
		const cancelled = sut.ask('Lisa', [lisaJP, lisaBP])
		sut.cancel()
		await expect(cancelled).resolves.toBeNull()
		sut.onSheetHidden()

		const dismissed = sut.ask('Lisa', [lisaJP, lisaBP])
		await vi.waitFor(() => expect(sut.isOpen).toBe(true))
		sut.onSheetClosed()
		await expect(dismissed).resolves.toBeNull()
		expect(sut.isOpen).toBe(false)
	})

	it('opens for a new question only once the previous close has finished', async () => {
		const sut = new NamesakeSheet()
		const first = sut.ask('Lisa', [lisaJP, lisaBP])
		sut.cancel()
		await expect(first).resolves.toBeNull()

		const second = sut.ask('Eve', [lisaJP, lisaBP])
		await Promise.resolve()
		expect(sut.isOpen).toBe(false)
		sut.onSheetHidden()
		await vi.waitFor(() => expect(sut.isOpen).toBe(true))
		expect(sut.heading).toContain('Eve')

		sut.choose(lisaBP)
		await expect(second).resolves.toBe(lisaBP)
	})

	it('lets a new question open when the sheet finishes closing within the close itself', async () => {
		const sut = new NamesakeSheet()
		const first = sut.ask('Lisa', [lisaJP, lisaBP])
		// With reduced motion the bottom sheet reports it is hidden as soon as
		// it is told to close.
		let isOpen = true
		Object.defineProperty(sut, 'isOpen', {
			get: () => isOpen,
			set: (value: boolean) => {
				isOpen = value
				if (!value) sut.onSheetHidden()
			},
		})

		sut.cancel()
		await expect(first).resolves.toBeNull()

		const second = sut.ask('Eve', [lisaJP, lisaBP])
		await vi.waitFor(() => expect(sut.heading).toContain('Eve'))
		sut.choose(lisaBP)
		await expect(second).resolves.toBe(lisaBP)
	})

	it('ignores the dismissal of a sheet it already closed, so it answers the new question', async () => {
		const sut = new NamesakeSheet()
		void sut.ask('Lisa', [lisaJP, lisaBP])
		// The fan swipes the sheet away: the bottom sheet starts to dismiss
		// and reports it only when it has finished.
		const second = sut.ask('Eve', [lisaJP, lisaBP])
		sut.onSheetClosed()
		sut.onSheetHidden()
		await vi.waitFor(() => expect(sut.isOpen).toBe(true))
		expect(sut.heading).toContain('Eve')

		sut.choose(lisaJP)
		await expect(second).resolves.toBe(lisaJP)
	})

	it('answers an open question with nothing when a new one is asked', async () => {
		const sut = new NamesakeSheet()
		const first = sut.ask('Lisa', [lisaJP, lisaBP])

		void sut.ask('Eve', [lisaJP, lisaBP])

		await expect(first).resolves.toBeNull()
	})
})
