import type { QuestKind } from '../../entities/quest'
import { QUEST_KINDS } from '../../entities/quest'

/**
 * What each Quest's ticket is printed with, as the approved prototype prints it:
 * two inks and a key colour on coloured stock.
 */
const INKS: Record<
	QuestKind,
	{ a: string; b: string; p: string; sky: string; ink: string; seal?: string }
> = {
	follow: {
		a: '#e8304a',
		b: '#ff9f1a',
		p: '#ffe873',
		sky: '#fff4b8',
		ink: '#2b1045',
	},
	'sign-up': {
		a: '#3346d3',
		b: '#ff5d8f',
		p: '#ffc4da',
		sky: '#ffe3ee',
		ink: '#1c1450',
		seal: '#2336b8',
	},
	install: {
		a: '#ee2f63',
		b: '#ffd23c',
		p: '#b5e8ff',
		sky: '#e0f6ff',
		ink: '#12214f',
	},
	push: {
		a: '#e2213c',
		b: '#7a3ff0',
		p: '#ffbd85',
		sky: '#ffe0c4',
		ink: '#2c0d3d',
		seal: '#5a1fc4',
	},
	journey: {
		a: '#ff5638',
		b: '#1f86dd',
		p: '#b3f0cb',
		sky: '#dcf9e6',
		ink: '#0c2b3a',
	},
	hype: {
		a: '#ff4f1a',
		b: '#4356e8',
		p: '#dccfff',
		sky: '#f0e9ff',
		ink: '#1c114d',
	},
	'share-tier-list': {
		a: '#e93ec6',
		b: '#8d7bd8',
		p: '#fff3df',
		sky: '#ffe9b8',
		ink: '#21143f',
	},
	'share-lineup': {
		a: '#e5264f',
		b: '#ffca3a',
		p: '#ffb1a6',
		sky: '#ffe2dc',
		ink: '#360c33',
		seal: '#5b1a9c',
	},
}

/** A ticket's inks, which the templates set as custom properties. */
export interface QuestInks {
	a: string
	b: string
	p: string
	sky: string
	ink: string
	seal: string
}

/** The inks the ticket's stylesheet and drawing read. */
export function questInks(kind: QuestKind): QuestInks {
	const ink = INKS[kind]
	return { ...ink, seal: ink.seal ?? '#c4122f' }
}

/** The colours of the paper bits a torn ticket throws. */
export function questPaper(kind: QuestKind): string[] {
	const ink = INKS[kind]
	return [ink.a, ink.b, ink.p, ink.p, ink.sky]
}

/** The printed number of a Quest's ticket. */
export function questNumber(kind: QuestKind): string {
	return `No.0${417 + QUEST_KINDS.indexOf(kind) * 37}`
}

/** The typeface of the number and the drawing, fetched only for a ticket. */
const ANTON = 'https://fonts.googleapis.com/css2?family=Anton&display=swap'

let sheet: Promise<void> | null = null

/**
 * Resolves once the ticket's typefaces are here, with the characters of `text`
 * in the brand typeface, or cannot be had: a ticket then shows in the next
 * typeface of its stack rather than never.
 */
export async function questFonts(text: string): Promise<void> {
	sheet ??= new Promise((resolve) => {
		const link = document.createElement('link')
		link.rel = 'stylesheet'
		link.href = ANTON
		link.addEventListener('load', () => resolve())
		link.addEventListener('error', () => {
			link.remove()
			sheet = null
			resolve()
		})
		document.head.append(link)
	})
	await Promise.allSettled([
		sheet.then(() => document.fonts.load('400 12px Anton')),
		import('../../styles/brand-typeface/brand-typeface').then(() =>
			document.fonts.load('400 20px "851 Makapop"', text),
		),
	])
}
