/**
 * The two live lineup images, a festival poster and a festival timetable, as
 * the `poster` and `grid` functions of the approved samples draw them (see
 * `lib/share/stage-canvas.ts`). Each lays its content out at the samples'
 * sizes and, when that is taller than its area, scales every height and font
 * in the area by one factor. They are drawn from a {@link LiveLineup} and
 * words only, so nothing else of the fan's account can be in them.
 */

import { artistColor } from '../../../adapter/view/artist-colors'
import { drawHaloText } from '../../../lib/share/halo-text'
import {
	HAIRLINE,
	INK,
	INK_ON_ACCENT,
	POSTER_BAND,
	readStageColors,
	SKY_POSTER,
	SKY_TIMETABLE,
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
	nameFace,
	renderImage,
	say,
} from '../../../lib/share/stage-canvas'
import type { LineupConcert, LineupLevel, LiveLineup } from './live-lineup'

/** The images' words, in the fan's language. */
export interface LineupImageText {
	/** The two words beside the year. */
	title: readonly [string, string]
	/** Names the concerts whose ticket the fan does not have yet. */
	chasing: string
	/** How many concerts were left out. */
	more(count: number): string
}

export interface LineupImage {
	lineup: LiveLineup
	/** The display name of whoever makes the image; absent: none is shown. */
	displayName?: string
	text: LineupImageText
}

/** The smallest type a caption is scaled down to. */
const MIN_CAPTION_PX = 18

/*
 * How far a text too wide for its place is shrunk before it is cut with an
 * ellipsis. These are the sizes the samples' own data needs: at the tier list's
 * 24 px their longest artist's name would be cut.
 */
const MIN_FITTED_NAME_PX = 18
const MIN_FITTED_DATE_PX = 16

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const MONTHS = [
	'JAN',
	'FEB',
	'MAR',
	'APR',
	'MAY',
	'JUN',
	'JUL',
	'AUG',
	'SEP',
	'OCT',
	'NOV',
	'DEC',
]

function dateLabel(year: number, c: LineupConcert): [string, string] {
	return [
		`${c.month}/${c.day}`,
		WEEKDAYS[new Date(year, c.month - 1, c.day).getDay()],
	]
}

// ---- Festival poster ----

const POSTER_TOP = 372
const POSTER_BOTTOM = 1288
/** A name's size: the higher the hype level, the larger. */
const POSTER_NAME_PX: Record<LineupLevel, number> = {
	away: 168,
	nearby: 70,
	home: 58,
}
/** An AWAY artist has a line to itself; the others stand two to a line. */
const AWAY_LINE = { height: 216, baseline: 128, caption: 34, width: 960 }
const SHARED_LINE = { height: 118, baseline: 42, caption: 25, width: 480 }
/** At most this many artists count as few, and the stack grows up to this factor. */
const SPARSE_ACTS = 4
/** Up to the factor that gives a Nearby name the size of an AWAY one. */
const SPARSE_GROWTH = 2.4
/** A few artists stand above the crowd, whose raised arms start near 1150. */
const SPARSE_TOP = 400
/** With the chasing label above, whose yellow pill ends at y 381. */
const SPARSE_TOP_CHASING = 450
const SPARSE_BOTTOM = 1130
/** The band of concerts still being chased, three to a line. */
const BAND = {
	height: 148,
	line: 90,
	baseline: 90,
	name: 46,
	caption: 23,
	width: 310,
	spacing: 350,
}

/** A Paid artist on the poster, with each of the artist's Paid concerts. */
export interface PosterAct {
	artist: string
	hue: number
	level: LineupLevel
	concerts: LineupConcert[]
}

export interface PosterLayout {
	/** What every height and font of the area is multiplied by; at most 1, or 2.4 for a few artists. */
	factor: number
	/** No concert is Paid: the lines hold the chased ones. */
	chasing: boolean
	/** The lines of Paid artists, top to bottom, with each name's baseline. */
	lines: { acts: PosterAct[]; baseline: number }[]
	/** The band of concerts still being chased, absent when there is none. */
	band?: { top: number; lines: LineupConcert[][]; baselines: number[] }
}

function posterActs(concerts: readonly LineupConcert[]): PosterAct[] {
	const acts = new Map<string, PosterAct>()
	for (const c of concerts) {
		const act = acts.get(c.artist)
		if (act) act.concerts.push(c)
		else {
			const { artist, hue, level } = c
			acts.set(artist, { artist, hue, level, concerts: [c] })
		}
	}
	return [...acts.values()]
}

function chunk<T>(items: readonly T[], size: number): T[][] {
	return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
		items.slice(i * size, (i + 1) * size),
	)
}

function captionPx(px: number, factor: number): number {
	return Math.max(MIN_CAPTION_PX, px * factor)
}

function actLineHeight(acts: readonly PosterAct[], factor: number): number {
	const line = acts[0].level === 'away' ? AWAY_LINE : SHARED_LINE
	const dates = Math.max(...acts.map((a) => a.concerts.length))
	const caption = captionPx(line.caption, factor)
	// A caption held at its floor needs more room than the scaled line gives.
	return (
		line.height * factor +
		dates * (caption - line.caption * factor) * 1.5 +
		(dates - 1) * caption * 1.35
	)
}

function bandLineExtra(factor: number): number {
	return (captionPx(BAND.caption, factor) - BAND.caption * factor) * 1.5
}

function bandHeight(lines: number, factor: number): number {
	if (lines === 0) return 0
	return (
		(BAND.height + (lines - 1) * BAND.line) * factor +
		lines * bandLineExtra(factor)
	)
}

/** The largest factor, at most `max`, at which `height` fits in `room`. */
function fittingFactor(
	height: (factor: number) => number,
	room: number,
	max = 1,
): number {
	if (height(max) <= room) return max
	let low = 0
	let high = max
	for (let i = 0; i < 20; i++) {
		const middle = (low + high) / 2
		if (height(middle) <= room) low = middle
		else high = middle
	}
	return low
}

export function posterLayout(concerts: readonly LineupConcert[]): PosterLayout {
	const paid = concerts.filter((c) => c.paid)
	// With no ticket yet, a band under an empty line-up would leave the poster
	// bare: the chased concerts are the line-up.
	const chasing = paid.length === 0 && concerts.length > 0
	const acts = posterActs(chasing ? concerts : paid)
	const chased = chunk(chasing ? [] : concerts.filter((c) => !c.paid), 3)
	// A few artists leave the area bare at the samples' sizes: each then has a
	// line of its own and the whole stack grows, names keeping their order of
	// size, until it fills the area.
	const ordered = [
		...acts.filter((a) => a.level === 'away'),
		...acts.filter((a) => a.level === 'nearby'),
		...acts.filter((a) => a.level === 'home'),
	]
	const alone = chunk(ordered, 1)
	// The chasing label stands above the first name and needs the room too.
	const sparseTop = chasing ? SPARSE_TOP_CHASING : SPARSE_TOP
	const sparseRoom = SPARSE_BOTTOM - sparseTop
	// Few artists with room for them at the samples' sizes: growing them never
	// leaves them smaller than the standard layout would, which shrinks them to
	// the whole area only when more artists make it needed.
	const sparse =
		acts.length <= SPARSE_ACTS &&
		chased.length === 0 &&
		alone.reduce((sum, line) => sum + actLineHeight(line, 1), 0) <= sparseRoom
	const lines = sparse
		? alone
		: [
				...chunk(
					acts.filter((a) => a.level === 'away'),
					1,
				),
				...chunk(
					[
						...acts.filter((a) => a.level === 'nearby'),
						...acts.filter((a) => a.level === 'home'),
					],
					2,
				),
			]
	const actsHeight = (f: number): number =>
		lines.reduce((sum, line) => sum + actLineHeight(line, f), 0)
	const total = (f: number): number =>
		actsHeight(f) + bandHeight(chased.length, f)
	const areaTop = sparse ? sparseTop : POSTER_TOP
	const room = (sparse ? SPARSE_BOTTOM : POSTER_BOTTOM) - areaTop
	const factor = fittingFactor(total, room, sparse ? SPARSE_GROWTH : 1)

	// The band stands at the bottom; the artists are centred in what is left.
	let y = areaTop + Math.max(0, room - total(factor)) / 2
	const placed = lines.map((line) => {
		const { baseline } = line[0].level === 'away' ? AWAY_LINE : SHARED_LINE
		const result = { acts: line, baseline: y + baseline * factor }
		y += actLineHeight(line, factor)
		return result
	})
	if (chased.length === 0) return { factor, chasing, lines: placed }
	const top = POSTER_BOTTOM - bandHeight(chased.length, factor)
	return {
		factor,
		chasing,
		lines: placed,
		band: {
			top,
			lines: chased,
			baselines: chased.map(
				(_, i) =>
					top +
					BAND.baseline * factor +
					i * (BAND.line * factor + bandLineExtra(factor)),
			),
		},
	}
}

function drawTitle(
	ctx: CanvasRenderingContext2D,
	{ lineup, text }: LineupImage,
): void {
	ctx.save()
	ctx.shadowColor = TITLE_GLOW
	ctx.shadowBlur = 50
	say(ctx, String(lineup.year), 52, 296, latin(206), '#fff')
	ctx.restore()
	const face = (px: number): string => jp(900, px)
	const first = fitText(ctx, text.title[0], 510, 90, face, 40)
	ctx.fillStyle = '#fff'
	ctx.textAlign = 'left'
	ctx.fillText(first, 510, 196)
	// The count of what was left out stands at the end of the second line.
	const room = lineup.more > 0 ? 330 : 510
	const second = fitText(ctx, text.title[1], room, 90, face, 40)
	ctx.fillStyle = TITLE_ACCENT
	ctx.fillText(second, 510, 294)
	if (lineup.more > 0) {
		const more = fitText(ctx, text.more(lineup.more), 160, 34, face, 18)
		ctx.fillStyle = '#fff'
		ctx.textAlign = 'right'
		ctx.fillText(more, IMAGE_WIDTH - 60, 294)
		ctx.textAlign = 'left'
	}
}

/**
 * One name and its date lines, centred on `x`: lit when the fan has the
 * ticket, and the same for one still being chased: the images draw every
 * concert in one style.
 */
function drawAct(
	ctx: CanvasRenderingContext2D,
	year: number,
	act: { artist: string; hue: number; concerts: readonly LineupConcert[] },
	x: number,
	baseline: number,
	width: number,
	namePx: number,
	caption: number,
	factor: number,
): void {
	const upper = act.artist.toUpperCase()
	const name = fitText(
		ctx,
		upper,
		width,
		namePx * factor,
		(px) => nameFace(upper, px),
		MIN_FITTED_NAME_PX,
	)
	ctx.textAlign = 'center'
	ctx.save()
	ctx.shadowColor = artistColor('poster-glow', act.hue)
	ctx.shadowBlur = 40
	ctx.fillStyle = artistColor('poster-name', act.hue)
	ctx.fillText(name, x, baseline)
	ctx.restore()
	const px = captionPx(caption, factor)
	for (const [i, c] of act.concerts.entries()) {
		const [date, weekday] = dateLabel(year, c)
		const line = fitText(
			ctx,
			`${date} ${weekday}  ${c.venue}`,
			width,
			px,
			(size) => jp(700, size),
			MIN_FITTED_DATE_PX,
		)
		ctx.fillStyle = '#fff'
		ctx.textAlign = 'center'
		ctx.fillText(line, x, baseline + px * 1.5 + i * px * 1.35)
	}
}

export function drawPoster(
	ctx: CanvasRenderingContext2D,
	image: LineupImage,
): void {
	const { lineup, text } = image
	const { factor, chasing, lines, band } = posterLayout(lineup.concerts)

	drawStage(ctx, 77, SKY_POSTER)
	drawCrowd(ctx, 31, 1212)
	drawBrand(ctx, image.displayName)
	drawTitle(ctx, image)

	for (const { acts, baseline } of lines) {
		for (const [i, act] of acts.entries()) {
			const line = act.level === 'away' ? AWAY_LINE : SHARED_LINE
			// An artist alone on a line has the whole width, as an AWAY one has.
			const width = acts.length === 1 ? AWAY_LINE.width : line.width
			const x = acts.length === 1 ? IMAGE_WIDTH / 2 : i === 0 ? 280 : 800
			drawAct(
				ctx,
				lineup.year,
				act,
				x,
				baseline,
				width,
				POSTER_NAME_PX[act.level],
				line.caption,
				factor,
			)
		}
	}

	if (chasing) drawChasingLabel(ctx, text.chasing, POSTER_TOP - 14, 1)

	if (band) {
		ctx.fillStyle = POSTER_BAND
		ctx.beginPath()
		const rectTop = band.top + 10 * factor
		ctx.roundRect(30, rectTop, IMAGE_WIDTH - 60, POSTER_BOTTOM - rectTop, 16)
		ctx.fill()
		drawChasingLabel(ctx, text.chasing, rectTop, factor)
		for (const [i, concerts] of band.lines.entries()) {
			const first = IMAGE_WIDTH / 2 - ((concerts.length - 1) * BAND.spacing) / 2
			for (const [j, c] of concerts.entries()) {
				drawAct(
					ctx,
					lineup.year,
					{ artist: c.artist, hue: c.hue, concerts: [c] },
					first + j * BAND.spacing,
					band.baselines[i],
					BAND.width,
					BAND.name,
					BAND.caption,
					factor,
				)
			}
		}
	}
}

/** The yellow label that sits on the band's top edge. */
function drawChasingLabel(
	ctx: CanvasRenderingContext2D,
	label: string,
	edge: number,
	factor: number,
): void {
	const px = captionPx(25, factor)
	const height = Math.max(px + 12, 46 * factor)
	ctx.font = jp(900, px)
	const width = Math.max(220 * factor, ctx.measureText(label).width + 40)
	const top = edge - height / 2
	ctx.fillStyle = TITLE_ACCENT
	ctx.beginPath()
	ctx.roundRect((IMAGE_WIDTH - width) / 2, top, width, height, height / 2)
	ctx.fill()
	say(
		ctx,
		label,
		IMAGE_WIDTH / 2,
		top + height / 2 + px * 0.36,
		jp(900, px),
		INK_ON_ACCENT,
		'center',
	)
}

// ---- Festival timetable ----

const STAGES: readonly [LineupLevel, string][] = [
	['away', 'AWAY STAGE'],
	['nearby', 'NEARBY STAGE'],
	['home', 'HOME STAGE'],
]
const GRID_TOP = 446
const GRID_BOTTOM = 1310
const GRID_LINE = 114
const CARD_HEIGHT = 104
const FIRST_COLUMN = 132
const COLUMN_WIDTH = 296
const COLUMN_GAP = 8

export interface GridCard {
	concert: LineupConcert
	/** Which stage's column, 0 to 2 from AWAY. */
	column: number
	y: number
}

export interface GridLayout {
	factor: number
	/** One row for each month that has a concert. */
	months: { month: number; y: number; cards: GridCard[] }[]
}

export function gridLayout(concerts: readonly LineupConcert[]): GridLayout {
	const months = [...new Set(concerts.map((c) => c.month))].sort(
		(a, b) => a - b,
	)
	const rows = months.map((month) => {
		const inMonth = concerts
			.filter((c) => c.month === month)
			.sort((a, b) => a.day - b.day)
		const columns = STAGES.map(([level]) =>
			inMonth.filter((c) => c.level === level),
		)
		// A month takes as many lines as its fullest column.
		return { month, columns, lines: Math.max(...columns.map((c) => c.length)) }
	})
	const lines = rows.reduce((sum, row) => sum + row.lines, 0)
	const factor = Math.min(1, (GRID_BOTTOM - GRID_TOP) / (lines * GRID_LINE))
	let y = GRID_TOP
	return {
		factor,
		months: rows.map((row) => {
			const top = y
			y += row.lines * GRID_LINE * factor
			return {
				month: row.month,
				y: top,
				cards: row.columns.flatMap((list, column) =>
					list.map((concert, i) => ({
						concert,
						column,
						y: top + i * GRID_LINE * factor,
					})),
				),
			}
		}),
	}
}

function columnX(column: number): number {
	return FIRST_COLUMN + column * (COLUMN_WIDTH + COLUMN_GAP)
}

export function drawTimetableGrid(
	ctx: CanvasRenderingContext2D,
	image: LineupImage,
): void {
	const { lineup } = image
	const { factor, months } = gridLayout(lineup.concerts)

	drawStage(ctx, 41, SKY_TIMETABLE)
	const stage = readStageColors()
	drawBrand(ctx, image.displayName)
	drawTitle(ctx, image)
	for (const [i, [level, name]] of STAGES.entries()) {
		const x = columnX(i)
		ctx.fillStyle = stage[level]
		ctx.fillRect(x, 372, COLUMN_WIDTH, 58)
		say(ctx, name, x + COLUMN_WIDTH / 2, 415, latin(34), INK, 'center')
	}

	for (const row of months) {
		say(
			ctx,
			MONTHS[row.month - 1],
			42,
			row.y + 66 * factor,
			latin(Math.max(MIN_CAPTION_PX, 40 * factor)),
			'#fff',
		)
		ctx.fillStyle = HAIRLINE
		ctx.fillRect(42, row.y - 6 * factor, IMAGE_WIDTH - 84, 2)
		for (const card of row.cards) drawCard(ctx, lineup.year, card, factor)
	}
}

function drawCard(
	ctx: CanvasRenderingContext2D,
	year: number,
	{ concert, column, y }: GridCard,
	factor: number,
): void {
	const x = columnX(column)
	const height = CARD_HEIGHT * factor
	const fill = ctx.createLinearGradient(x, y, x + COLUMN_WIDTH, y + height)
	fill.addColorStop(0, artistColor('card-fill-from', concert.hue))
	fill.addColorStop(1, artistColor('card-fill-to', concert.hue))
	ctx.beginPath()
	ctx.roundRect(x, y, COLUMN_WIDTH, height, 12)
	ctx.fillStyle = fill
	ctx.fill()

	const upper = concert.artist.toUpperCase()
	const name = fitText(
		ctx,
		upper,
		COLUMN_WIDTH - 32,
		42 * factor,
		(px) => nameFace(upper, px),
		MIN_FITTED_NAME_PX,
	)
	ctx.textAlign = 'left'
	drawHaloText(ctx, name, x + 16, y + 54 * factor, concert.hue)

	const [date, weekday] = dateLabel(year, concert)
	const line = shrinkText(
		ctx,
		`${date} ${weekday} ${concert.venue}`,
		COLUMN_WIDTH - 28,
		captionPx(22, factor),
	)
	drawHaloText(ctx, line, x + 16, y + 86 * factor, concert.hue)
}

/** As {@link fitText} for a caption, in steps of 1 px as the sample takes. */
function shrinkText(
	ctx: CanvasRenderingContext2D,
	text: string,
	max: number,
	px: number,
): string {
	for (let size = px; size >= MIN_FITTED_DATE_PX; size--) {
		ctx.font = jp(700, size)
		if (ctx.measureText(text).width <= max) return text
	}
	return fitText(
		ctx,
		text,
		max,
		MIN_FITTED_DATE_PX,
		(size) => jp(700, size),
		MIN_FITTED_DATE_PX,
	)
}

// ---- As files ----

/** Every character the images draw, so their fonts are loaded first. */
function glyphs({ lineup, text, displayName }: LineupImage): string {
	return [
		'LIVERTY MUSIC …',
		displayName ?? '',
		...text.title,
		text.chasing,
		text.more(lineup.more),
		...lineup.concerts.flatMap((c) => [
			c.artist,
			c.artist.toUpperCase(),
			c.venue,
		]),
		...WEEKDAYS,
		...MONTHS,
		...STAGES.map(([, name]) => name),
		'0123456789/…',
	].join('')
}

export function renderPoster(image: LineupImage): Promise<Blob> {
	return renderImage(glyphs(image), (ctx) => drawPoster(ctx, image))
}

export function renderTimetableGrid(image: LineupImage): Promise<Blob> {
	return renderImage(glyphs(image), (ctx) => drawTimetableGrid(ctx, image))
}
