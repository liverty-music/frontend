/**
 * The tier list image (遠征 Tier 表): the fan's artists under AWAY, NEARBY and
 * HOME, as the `tier` function of the approved samples draws it (see
 * `lib/share/stage-canvas.ts`). It is drawn from these values only, so nothing
 * else of the fan's account can be in it.
 */
import type { Hype } from '../../../entities/follow'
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
	text: TierImageText
}

/** The most artists the image shows. */
export const TIER_ARTIST_LIMIT = 30

const LEVELS: readonly [TierLevel, string, string][] = [
	['away', 'AWAY', '#ff4fd0'],
	['nearby', 'NEARBY', '#2fe0ea'],
	['home', 'HOME', '#ffb04d'],
]

const ROWS_TOP = 360
/** The sample's row height: a lower row draws its level's name smaller. */
const SAMPLE_ROW_HEIGHT = 254
/** Three equal rows end at y 1256, where the sample's closing line began. */
const ROW_HEIGHT = 288
const ROW_GAP = 16
const ROW_PADDING = 14
const TILE_GAP = 12
/** A tile this tall holds a name of {@link MIN_NAME_PX}: the name is 62% of it. */
const MIN_TILE_HEIGHT = MIN_NAME_PX / 0.62

export interface TierRow {
	level: TierLevel
	artists: TierImageArtist[]
	y: number
	height: number
}

export interface TierLayout {
	rows: TierRow[]
	/** Artists the image leaves out. */
	more: number
}

/** The artists the image lists: AWAY first, then NEARBY, then HOME. */
export function tierArtists(
	artists: readonly TierImageArtist[],
): TierImageArtist[] {
	return LEVELS.flatMap(([level]) => artists.filter((a) => a.hype === level))
}

/**
 * Which artists stand in which row, and how tall each row is. The three rows
 * are equal until one holds more artists than fit; that row then takes height
 * from the others.
 */
export function tierLayout(artists: readonly TierImageArtist[]): TierLayout {
	const ranked = tierArtists(artists)
	const shown = ranked.slice(0, TIER_ARTIST_LIMIT)
	const lists = LEVELS.map(([level]) => shown.filter((a) => a.hype === level))
	const heights = rowHeights(lists.map((list) => minRowHeight(list.length)))
	let y = ROWS_TOP
	const rows = LEVELS.map(([level], i) => {
		const row = { level, artists: lists[i], y, height: heights[i] }
		y += heights[i] + ROW_GAP
		return row
	})
	return { rows, more: ranked.length - shown.length }
}

function columns(count: number): number {
	return count > 4 ? 3 : 2
}

function tileRows(count: number): number {
	return Math.max(1, Math.ceil(count / columns(count)))
}

function minRowHeight(count: number): number {
	const n = tileRows(count)
	return n * MIN_TILE_HEIGHT + (n - 1) * TILE_GAP + 2 * ROW_PADDING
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
	}
	for (const i of free) heights[i] = left / free.length
	return heights
}

export function drawTierImage(
	ctx: CanvasRenderingContext2D,
	image: TierImage,
): void {
	const { text } = image
	const { rows, more } = tierLayout(image.artists)

	drawStage(ctx, 93, ['#14052b', '#33106b', '#7d1487', '#e0386f'])
	drawCrowd(ctx, 12, 1215)
	drawBrand(ctx)

	ctx.save()
	ctx.shadowColor = '#ff3d9a'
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
	ctx.fillStyle = '#ffe14d'
	ctx.fillText(second, 52, 306)
	ctx.restore()

	for (const [i, row] of rows.entries()) {
		const [, label, color] = LEVELS[i]
		drawRow(ctx, row, label, text.captions[row.level], color)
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
	{ artists, y, height }: TierRow,
	label: string,
	caption: string,
	color: string,
): void {
	const box = (): void => {
		ctx.beginPath()
		ctx.roundRect(44, y, IMAGE_WIDTH - 88, height, 18)
	}
	ctx.fillStyle = '#12052ac8'
	box()
	ctx.fill()
	ctx.save()
	box()
	ctx.clip()
	ctx.fillStyle = color
	ctx.fillRect(44, y, 250, height)
	ctx.restore()

	// A row that gave up height draws its level's name smaller to match.
	const scale = Math.min(1, height / SAMPLE_ROW_HEIGHT)
	const middle = y + height / 2
	say(
		ctx,
		label,
		169,
		middle + 11 * scale,
		latin(70 * scale),
		'#12052a',
		'center',
	)
	const meaning = fitText(
		ctx,
		caption,
		234,
		Math.max(18, 32 * scale),
		(px) => jp(900, px),
		18,
	)
	ctx.fillStyle = '#12052a'
	ctx.textAlign = 'center'
	ctx.fillText(meaning, 169, middle + 61 * scale)

	const cols = columns(artists.length)
	const n = tileRows(artists.length)
	const width = (716 - (cols - 1) * TILE_GAP) / cols
	const tall = (height - 2 * ROW_PADDING - (n - 1) * TILE_GAP) / n
	for (const [j, artist] of artists.entries()) {
		const x = 308 + (j % cols) * (width + TILE_GAP)
		const top = y + ROW_PADDING + Math.floor(j / cols) * (tall + TILE_GAP)
		// A last artist alone on a line of two takes the whole line.
		const alone = cols === 2 && j === artists.length - 1 && j % 2 === 0
		const w = alone ? 716 : width
		const fill = ctx.createLinearGradient(x, top, x + w, top + tall)
		fill.addColorStop(0, `hsl(${artist.hue} 78% 42%)`)
		fill.addColorStop(1, `hsl(${artist.hue + 45} 78% 28%)`)
		ctx.fillStyle = fill
		ctx.beginPath()
		ctx.roundRect(x, top, w, tall, 12)
		ctx.fill()
		const upper = artist.name.toUpperCase()
		const name = fitText(
			ctx,
			upper,
			w - 30,
			Math.min(64, tall * 0.62),
			(px) => nameFace(upper, px),
			MIN_NAME_PX,
		)
		ctx.fillStyle = '#fff'
		ctx.textAlign = 'center'
		ctx.textBaseline = 'middle'
		ctx.fillText(name, x + w / 2, top + tall / 2 + 5)
		ctx.textBaseline = 'alphabetic'
	}
}

/** Draw the tier list as a PNG. */
export async function renderTierImage(image: TierImage): Promise<Blob> {
	const { text } = image
	const written = [
		'LIVERTY MUSIC AWAY NEARBY HOME …',
		...text.title,
		...Object.values(text.captions),
		text.more(0),
		...image.artists.flatMap((a) => [a.name, a.name.toUpperCase()]),
	].join('')
	return await renderImage(written, (ctx) => drawTierImage(ctx, image))
}
