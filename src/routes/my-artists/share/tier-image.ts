/**
 * The tier list image (遠征 Tier 表): the fan's artists under AWAY, NEARBY and
 * HOME, as the `tier` function of the approved samples draws it (see
 * `lib/share/stage-canvas.ts`). It is drawn from these values only, so nothing
 * else of the fan's account can be in it.
 */
import { artistColor } from '../../../adapter/view/artist-colors'
import type { Hype } from '../../../entities/follow'
import { drawHaloText } from '../../../lib/share/halo-text'
import {
	INK,
	PANEL,
	readStageColors,
	SKY_TIER,
	TITLE_ACCENT,
	TITLE_GLOW,
} from '../../../lib/share/share-palette'
import {
	drawBrand,
	drawCrowd,
	drawStage,
	fitText,
	IMAGE_WIDTH,
	jp,
	latin,
	MIN_NAME_PX,
	nameFace,
	renderImage,
	say,
} from '../../../lib/share/stage-canvas'

export type TierLevel = Exclude<Hype, 'watch'>

export interface TierImageArtist {
	name: string
	/** The artist's colour identity, a hue (0–359). */
	hue: number
	hype: Hype
}

/** The image's words, in the fan's language. */
export interface TierImageText {
	/** The title's two lines. */
	title: readonly [string, string]
	/** What each level means, under its name. */
	captions: Readonly<Record<TierLevel, string>>
	/** How many artists were left out. */
	more(count: number): string
}

export interface TierImage {
	artists: readonly TierImageArtist[]
	/** The display name of whoever makes the image; absent: none is shown. */
	displayName?: string
	text: TierImageText
}

/** The most artists the image shows. */
export const TIER_ARTIST_LIMIT = 30

const LEVELS: readonly [TierLevel, string][] = [
	['away', 'AWAY'],
	['nearby', 'NEARBY'],
	['home', 'HOME'],
]

const ROWS_TOP = 360
/** Three equal rows end at y 1256, where the sample's closing line began. */
const ROW_HEIGHT = 288
const ROW_GAP = 16
const ROW_X = 44
const ROW_WIDTH = IMAGE_WIDTH - 2 * ROW_X
/** The band across the top of a row: the level's name and its caption. */
const BAND_HEIGHT = 76
const CARDS_PAD = 18
const CARDS_WIDTH = ROW_WIDTH - 2 * CARDS_PAD
const CARDS_PAD_TOP = 14
const CARD_GAP = 10
/** The names' sizes, from the largest to the least the spec allows. */
const NAME_SIZES = [36, 34, 32, 30, 28, 26, MIN_NAME_PX] as const
/** The widest a card may be, as a share of the row, tried in this order. */
const CARD_CAPS = [1, 1 / 2, 1 / 3, 1 / 4] as const

export interface TierCard {
	artist: TierImageArtist
	/** The name as drawn, upper case, cut with 「…」 when it is too wide. */
	text: string
	x: number
	y: number
	width: number
}

export interface TierRow {
	level: TierLevel
	artists: TierImageArtist[]
	cards: TierCard[]
	y: number
	height: number
}

export interface TierLayout {
	rows: TierRow[]
	/** Artists the image leaves out. */
	more: number
	/** The size of every name, in px. */
	nameSize: number
	/** The height of every card. */
	cardHeight: number
}

/** The width of `text` in the face of an artist's name at `px`. */
export type MeasureName = (text: string, px: number) => number

/** The measure of a canvas context. */
export function measureNames(ctx: CanvasRenderingContext2D): MeasureName {
	return (text, px) => {
		ctx.font = nameFace(text, px)
		return ctx.measureText(text).width
	}
}

/** The artists the image lists: AWAY first, then NEARBY, then HOME. */
export function tierArtists(
	artists: readonly TierImageArtist[],
): TierImageArtist[] {
	return LEVELS.flatMap(([level]) => artists.filter((a) => a.hype === level))
}

/** A card is as wide as its name needs, with room at both ends. */
const padOf = (px: number): number => Math.round(px * 0.6)
const cardHeightOf = (px: number): number => Math.round(px * 1.7)

/** The name cut with 「…」 until it fits in `max`. */
function cutName(
	text: string,
	max: number,
	px: number,
	measure: MeasureName,
): string {
	if (measure(text, px) <= max) return text
	const chars = [...text]
	while (chars.length > 1 && measure(`${chars.join('')}…`, px) > max) {
		chars.pop()
	}
	return `${chars.join('')}…`
}

/** The cards of a row, placed from the left onto as many lines as they need. */
function place(
	artists: readonly TierImageArtist[],
	px: number,
	cap: number,
	measure: MeasureName,
): { cards: TierCard[]; lines: number } {
	const pad = padOf(px)
	const high = cardHeightOf(px)
	const widest = CARDS_WIDTH * cap
	const cards: TierCard[] = []
	let x = 0
	let line = 0
	for (const artist of artists) {
		const upper = artist.name.toUpperCase()
		const text = cutName(upper, widest - 2 * pad, px, measure)
		const width = Math.min(widest, measure(text, px) + 2 * pad)
		if (x > 0 && x + width > CARDS_WIDTH) {
			x = 0
			line++
		}
		cards.push({
			artist,
			text,
			x: ROW_X + CARDS_PAD + x,
			y: line * (high + CARD_GAP),
			width,
		})
		x += width + CARD_GAP
	}
	return { cards, lines: line + 1 }
}

const rowNeeds = (lines: number, px: number): number =>
	BAND_HEIGHT +
	CARDS_PAD_TOP +
	lines * cardHeightOf(px) +
	(lines - 1) * CARD_GAP +
	CARDS_PAD

/**
 * Which artists stand in which row, where each card goes and how tall each row
 * is. Names are as large as the three rows can hold, never under
 * {@link MIN_NAME_PX}; the rows are equal until one holds more than fit, and
 * that row then takes height from the others.
 */
export function tierLayout(
	artists: readonly TierImageArtist[],
	measure: MeasureName,
): TierLayout {
	const ranked = tierArtists(artists)
	const shown = ranked.slice(0, TIER_ARTIST_LIMIT)
	const lists = LEVELS.map(([level]) => shown.filter((a) => a.hype === level))
	const total = ROW_HEIGHT * LEVELS.length
	let chosen: {
		px: number
		placed: ReturnType<typeof place>[]
		heights: number[]
	} | null = null
	// The largest names that fit, and then the narrowest cards at the least
	// size when even those do not.
	search: for (const cap of CARD_CAPS) {
		for (const px of NAME_SIZES) {
			const placed = lists.map((list) => place(list, px, cap, measure))
			const needs = placed.map((p) => rowNeeds(p.lines, px))
			chosen = { px, placed, heights: rowHeights(needs) }
			if (needs.reduce((sum, n) => sum + n, 0) <= total) break search
		}
	}
	if (!chosen) throw new Error('No layout was tried')
	let y = ROWS_TOP
	const rows = LEVELS.map(([level], i) => {
		const top = y + BAND_HEIGHT + CARDS_PAD_TOP
		const row = {
			level,
			artists: lists[i],
			cards: chosen.placed[i].cards.map((c) => ({ ...c, y: top + c.y })),
			y,
			height: chosen.heights[i],
		}
		y += chosen.heights[i] + ROW_GAP
		return row
	})
	return {
		rows,
		more: ranked.length - shown.length,
		nameSize: chosen.px,
		cardHeight: cardHeightOf(chosen.px),
	}
}

/**
 * Share the three rows' height equally, except that a row needing more gets
 * what it needs and the others share what is left.
 */
function rowHeights(needed: readonly number[]): number[] {
	const heights = needed.map(() => 0)
	let free = needed.map((_, i) => i)
	let left = ROW_HEIGHT * needed.length
	for (;;) {
		const share = left / free.length
		const over = free.filter((i) => needed[i] > share)
		if (over.length === 0) break
		for (const i of over) {
			heights[i] = needed[i]
			left -= needed[i]
		}
		free = free.filter((i) => !over.includes(i))
		if (free.length === 0) break
	}
	for (const i of free) heights[i] = left / free.length
	return heights
}

export function drawTierImage(
	ctx: CanvasRenderingContext2D,
	image: TierImage,
): void {
	const { text } = image
	const { rows, more, nameSize, cardHeight } = tierLayout(
		image.artists,
		measureNames(ctx),
	)
	const stage = readStageColors()

	drawStage(ctx, 93, SKY_TIER)
	drawCrowd(ctx, 12, 1215)
	drawBrand(ctx, image.displayName)

	ctx.save()
	ctx.shadowColor = TITLE_GLOW
	ctx.shadowBlur = 40
	const titleWidth = IMAGE_WIDTH - 104
	const first = fitText(
		ctx,
		text.title[0],
		titleWidth,
		64,
		(px) => jp(900, px),
		32,
	)
	ctx.fillStyle = '#fff'
	ctx.textAlign = 'left'
	ctx.fillText(first, 56, 190)
	const second = fitText(
		ctx,
		text.title[1],
		titleWidth,
		112,
		(px) => jp(900, px),
		48,
	)
	ctx.fillStyle = TITLE_ACCENT
	ctx.fillText(second, 52, 306)
	ctx.restore()

	for (const [i, row] of rows.entries()) {
		const [level, label] = LEVELS[i]
		drawRow(
			ctx,
			row,
			label,
			text.captions[row.level],
			stage[level],
			nameSize,
			cardHeight,
		)
	}

	if (more > 0) {
		say(
			ctx,
			text.more(more),
			IMAGE_WIDTH - 60,
			1304,
			jp(900, 30),
			'#fff',
			'right',
		)
	}
}

function drawRow(
	ctx: CanvasRenderingContext2D,
	{ cards, y, height }: TierRow,
	label: string,
	caption: string,
	color: string,
	nameSize: number,
	cardHeight: number,
): void {
	const box = (): void => {
		ctx.beginPath()
		ctx.roundRect(ROW_X, y, ROW_WIDTH, height, 18)
	}
	ctx.fillStyle = PANEL
	box()
	ctx.fill()
	// The band across the row, in the level's colour.
	ctx.save()
	box()
	ctx.clip()
	ctx.fillStyle = color
	ctx.fillRect(ROW_X, y, ROW_WIDTH, BAND_HEIGHT)
	ctx.restore()

	const baseline = y + BAND_HEIGHT / 2 + 16
	say(ctx, label, ROW_X + 26, baseline, latin(52), INK, 'left')
	const nameWidth = ctx.measureText(label).width
	const meaning = fitText(
		ctx,
		caption,
		ROW_WIDTH - 26 - nameWidth - 26 - 26,
		30,
		(px) => jp(900, px),
		18,
	)
	ctx.fillStyle = INK
	ctx.textAlign = 'left'
	ctx.fillText(meaning, ROW_X + 26 + nameWidth + 26, baseline - 2)

	for (const card of cards) {
		const fill = ctx.createLinearGradient(
			card.x,
			card.y,
			card.x + card.width,
			card.y + cardHeight,
		)
		fill.addColorStop(0, artistColor('card-fill-from', card.artist.hue))
		fill.addColorStop(1, artistColor('card-fill-to', card.artist.hue))
		ctx.fillStyle = fill
		ctx.beginPath()
		ctx.roundRect(card.x, card.y, card.width, cardHeight, 12)
		ctx.fill()
		ctx.font = nameFace(card.text, nameSize)
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		drawHaloText(
			ctx,
			card.text,
			card.x + card.width / 2,
			card.y + cardHeight / 2 + 2,
			card.artist.hue,
			nameSize,
		)
		ctx.textBaseline = 'alphabetic'
	}
}

/** Draw the tier list as a PNG. */
export async function renderTierImage(image: TierImage): Promise<Blob> {
	const { text } = image
	const written = [
		'LIVERTY MUSIC AWAY NEARBY HOME …',
		image.displayName ?? '',
		...text.title,
		...Object.values(text.captions),
		text.more(0),
		...image.artists.flatMap((a) => [a.name, a.name.toUpperCase()]),
	].join('')
	return await renderImage(written, (ctx) => drawTierImage(ctx, image))
}
