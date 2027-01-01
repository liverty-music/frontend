import type { QuestKind } from '../../entities/quest'

/*
 * The drawings of the quest tickets, as the approved prototype draws them
 * (OpenSpec change offer-quests-on-the-timetable, prototype/app.js). The inks
 * are the custom properties --a, --b, --p, --p2 and --ink of the ticket. The
 * module is fetched only when a ticket is to be shown.
 */

/* Two inks and a key colour on coloured stock, 120 x 80. Plate b is printed slightly out of register. */
const dots = (id: string, c: 'a' | 'b'): string =>
	`<pattern id="${id}" width="4.6" height="4.6" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><circle cx="2.3" cy="2.3" r="1.25" fill="var(--${c})"/></pattern>`
const W = '#fffaf0',
	star = (x: number, y: number, r: number): string =>
		`<path transform="translate(${x} ${y}) scale(${r})" d="M0-1 .24-.32.95-.31.38.12.59.81 0 .4-.59.81-.38.12-.95-.31-.24-.32z"/>`
const flame = (x: number, y: number, s: number): string =>
	`<path transform="translate(${x} ${y}) scale(${s})" d="M0 10C-7 10-9 4-7-1-6 1-5 2-4 2-5-4-2-8 2-11 1-6 8-3 8 3 8 7 5 10 0 10z"/>`
const arc = (x: number, y: number, r: number): string =>
	`<path d="M${x + r * 0.71} ${y - r * 0.71}A${r} ${r} 0 0 1 ${x + r * 0.71} ${y + r * 0.71}"/>`
const plate = 'transform="translate(1.1 -.9)"'
const ART: Record<QuestKind, (d: string, year: number) => string> = {
	/* a full house with one lit, empty seat */
	follow: (d) => {
		const fan = (x: number, y: number, c: string) =>
			`<path d="M${x - 10} ${y + 30}V${y + 9}a7 7 0 0 1 7-7h6a7 7 0 0 1 7 7v21z" fill="${c}"/><circle cx="${x}" cy="${y - 3}" r="6.500" fill="var(--ink)"/><path d="M${x - 8.5} ${y + 13}c0-14 17-14 17 0z" fill="var(--ink)"/>`
		return `<path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".7"/>${[9, 31, 89, 111].map((x) => fan(x, 12, 'var(--b)')).join('')}
  <path d="M50-4h20l30 90H20z" fill="${W}" opacity=".62"/>${[-1, 21, 99, 121].map((x) => fan(x, 43, 'var(--a)')).join('')}
  <path d="M43 60V38a9 9 0 0 1 9-9h16a9 9 0 0 1 9 9v22z" fill="${W}" stroke="var(--ink)" stroke-width="2.600" stroke-dasharray="5 3.500"/><path d="M37 50h6v12h34V50h6v26H37z" fill="var(--a)"/><path d="M41 76h5v8h-5zM74 76h5v8h-5z" fill="var(--ink)"/><path d="M43 62h34v5H43z" fill="var(--ink)" opacity=".3"/><g fill="var(--a)">${star(60, 45, 8.5)}</g>`
	},
	/* a stage pass whose name is still blank */
	'sign-up': (d) =>
		`<circle cx="62" cy="46" r="42" fill="url(#${d})"/><path d="M38-6 58 20M86-6 64 20" stroke="var(--a)" stroke-width="7"/><path d="M38-6 58 20M86-6 64 20" stroke="${W}" stroke-width="1.400" stroke-dasharray="3 3"/>
  <g transform="rotate(-7 60 50)"><path class="m" d="M35 20h52a4 4 0 0 1 4 4v52a4 4 0 0 1-4 4H35a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4z" fill="var(--b)" transform="translate(3 2.500)"/><rect x="31" y="20" width="60" height="60" rx="4" fill="${W}"/><path d="M31 24a4 4 0 0 1 4-4h52a4 4 0 0 1 4 4v15H31z" fill="var(--a)"/><rect x="54" y="15" width="14" height="9" rx="2.500" fill="var(--ink)"/><text x="61" y="36" text-anchor="middle" font-family="Anton" font-size="12" letter-spacing="1.500" fill="${W}">MEMBER</text>
  <circle cx="44" cy="51" r="5.500" fill="var(--ink)"/><path d="M35 66c0-12 18-12 18 0z" fill="var(--ink)"/><rect x="57.500" y="46" width="28" height="19" rx="2" fill="none" stroke="var(--ink)" stroke-width="1.800" stroke-dasharray="4 2.500"/><text x="60" y="53.500" font-family="Anton" font-size="6" letter-spacing=".4" fill="var(--a)">NAME</text><path d="M61 61h20" stroke="var(--ink)" stroke-width="1.400"/><path d="M36 73h49" stroke="var(--ink)" stroke-width="2.400"/></g>
  <g transform="rotate(38 98 52)"><path d="M94 30h8v28l-4 9-4-9z" fill="var(--ink)"/><path d="M94 35h8v5h-8z" fill="var(--b)"/></g>`,
	/* the curtain goes up inside a phone */
	install: (d) =>
		`<path class="m" d="M60 40-10-14V18zM60 40 130-14V18zM60 40-10 50v28zM60 40l70 10v28z" fill="var(--b)" ${plate}/><path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".5"/>
  <rect x="36" y="3" width="48" height="84" rx="8" fill="var(--ink)"/><rect x="40" y="8" width="40" height="74" rx="4" fill="${W}"/><path class="m" d="M60 8 47 66h26z" fill="var(--b)"/><g fill="var(--ink)"><circle cx="60" cy="37" r="4.500"/><path d="M54 62l2-18h8l2 18z"/><path d="m63 45 9-8 1.500 2-9 10z"/></g><path d="M50 61h20v4H50z" fill="var(--ink)"/>
  <path d="M40 8h40v7q-5 5-10 0-5 5-10 0-5 5-10 0-5 5-10 0z" fill="var(--a)"/><path d="M40 8h10q1 32-10 48zM80 8H70q-1 32 10 48z" fill="var(--a)"/><path d="M44 12q0 24-4 36M76 12q0 24 4 36" fill="none" stroke="var(--ink)" stroke-width="1.300" opacity=".5"/>
  <g fill="var(--ink)"><circle cx="7" cy="75" r="8"/><circle cx="25" cy="78" r="8.500"/><circle cx="45" cy="80" r="8"/><circle cx="64" cy="79" r="8.500"/><circle cx="83" cy="80" r="8"/><circle cx="101" cy="77" r="8.500"/><circle cx="117" cy="76" r="8"/><path d="m20 76-4-25 5-1 7 26zM98 75l6-26 5 1-4 26z"/></g>`,
	/* a megaphone at full volume */
	push: (d) =>
		`<path d="M-4 84 124 34v50z" fill="url(#${d})"/><g class="m" fill="none" stroke="var(--b)" stroke-width="6.500" stroke-linecap="round" ${plate}>${arc(50, 38, 30)}${arc(50, 38, 44)}${arc(50, 38, 58)}</g>
  <path d="M20 29 60 5v64L20 47z" fill="var(--a)"/><path d="M20 38 60 37v32L20 47z" fill="var(--ink)" opacity=".28"/><path d="M8 28h14v20H8a5 5 0 0 1-5-5V33a5 5 0 0 1 5-5zM14 48h12l5 22H19z" fill="var(--ink)"/><ellipse cx="60" cy="37" rx="7.500" ry="32" fill="var(--ink)"/><ellipse cx="61.500" cy="37" rx="4" ry="21" fill="${W}"/><ellipse cx="61" cy="37" rx="2.600" ry="9" fill="var(--a)"/>
  <path d="m28 24 22-13" stroke="${W}" stroke-width="2.600" stroke-linecap="round"/>`,
	/* a hand of tickets, one drawn */
	journey: (d) => {
		const t = (r: number, y: number, c: string, s: string) =>
			`<g transform="rotate(${r} 60 118) translate(0 ${y + 5})"><path d="M44 14h32v25a3.500 3.500 0 0 0 0 7v26H44V46a3.500 3.500 0 0 0 0-7z" fill="${c}"/><path d="M48 42.500h24" stroke="var(--ink)" stroke-width="1.600" stroke-dasharray="2.400 2.400"/>${s}</g>`
		const lines = `<path d="M50 52h20M50 58h13" stroke="var(--ink)" stroke-width="2.600"/>`
		return `<circle class="m" cx="60" cy="34" r="33" fill="var(--b)" opacity=".5" ${plate}/><path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".55"/>
  ${t(-27, 6, 'var(--b)', `<g fill="${W}">${star(60, 29, 8)}</g>` + lines)}${t(27, 6, 'var(--b)', `<circle cx="60" cy="29" r="7.500" fill="${W}"/><circle cx="60" cy="29" r="2.500" fill="var(--ink)"/>` + lines)}
  ${t(-13, 3, W, `<path d="m54 34 6-14 6 14z" fill="var(--a)"/>` + lines)}${t(13, 3, W, `<path d="M53 24h14v11H53z" fill="var(--b)"/>` + lines)}
  ${t(0, -11, 'var(--a)', `<g fill="${W}">${star(60, 29, 10)}</g>` + lines)}`
	},
	/* an express with the heat behind it */
	hype: (d) =>
		`<path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".55"/><circle class="m" cx="90" cy="26" r="21" fill="var(--b)" opacity=".5" ${plate}/>
  <g fill="var(--a)" transform="rotate(-80 24 44)">${flame(24, 30, 3.1)}</g><g fill="${W}" transform="rotate(-80 30 45)">${flame(30, 38, 1.55)}</g>
  <path d="M30 24h42c22 2 38 16 45 28 2 5-1 8-6 8H30z" fill="${W}"/><path d="M30 47h85c4 5 2 13-4 13H30z" fill="var(--b)"/><path d="M30 44h83l3 4H30z" fill="var(--a)"/><path d="M80 27c12 3 20 9 25 15H86c-5 0-8-5-6-15z" fill="var(--ink)"/><g fill="var(--ink)"><rect x="35" y="30" width="9" height="8" rx="2"/><rect x="49" y="30" width="9" height="8" rx="2"/><rect x="63" y="30" width="9" height="8" rx="2"/><path d="M34 60h74l-5 6H38z"/></g><path d="M-4 70h128" stroke="var(--ink)" stroke-width="3"/><path d="M4 76h22M36 76h30M78 76h38" stroke="var(--ink)" stroke-width="2"/>`,
	/* the tier table: its real rows, hottest on top */
	'share-tier-list': (d) => {
		const row = (y: number, w: number, c: string, t: string, n: string) =>
			`<path d="M4 ${y}h${w}v21H4z" fill="${c}"/><path d="M4 ${y}h31v21H4z" fill="var(--ink)"/><text x="19.500" y="${y + 14.5}" text-anchor="middle" font-family="Anton" font-size="${t.length > 4 ? 8.5 : 11}" letter-spacing=".5" fill="${W}">${t}</text>${n}`
		const face = (x: number, y: number, c: string) =>
			`<circle cx="${x}" cy="${y}" r="8" fill="${W}"/><circle cx="${x}" cy="${y - 1.5}" r="3" fill="${c}"/><path d="M${x - 5.5} ${y + 5.5}c0-7 11-7 11 0a8 8 0 0 1-11 0z" fill="${c}"/>`
		return `<path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".5"/><g transform="rotate(-5 60 42)"><path class="m" d="M7 8h94v21H7zM7 32h75v21H7zM7 56h56v21H7z" fill="var(--b)" opacity=".45" transform="translate(1.500 2)"/>
  ${row(6, 96, '#f05ad6', 'AWAY', face(47, 16.5, 'var(--ink)') + face(66, 16.5, '#c0269c') + face(85, 16.5, 'var(--ink)'))}${row(30, 77, '#16c4cb', 'NEARBY', face(47, 40.5, '#08777d') + face(66, 40.5, 'var(--ink)'))}${row(54, 58, '#ff9330', 'HOME', face(47, 64.5, '#b34c00'))}</g>`
	},
	/* the fan's own festival poster, fresh on the wall */
	'share-lineup': (d, year) =>
		`<path d="M0 0h120v84H0z" fill="url(#${d})" opacity=".6"/><g transform="rotate(5 60 42)"><path d="M29 3h66v88H29z" fill="var(--ink)" opacity=".35"/><path d="M25 0h66v88H25z" fill="${W}"/><path d="M28 3h60v42H28z" fill="var(--b)"/>
  <clipPath id="c${d}"><path d="M28 3h60v42H28z"/></clipPath><g fill="var(--a)" clip-path="url(#c${d})">${[-72, -48, -24, 0, 24, 48, 72].map((r) => `<path d="M55.500-6h5L58 40z" transform="rotate(${r} 58 40)"/>`).join('')}</g><circle cx="58" cy="37" r="12" fill="${W}"/><path d="M28 45V36l13-10 12 11 9-7 14 9 12-8v14z" fill="var(--ink)"/>
  <text x="58" y="62" text-anchor="middle" font-family="Anton" font-size="17" letter-spacing="1.500" fill="var(--a)">${year}</text><path d="M32 67h52M36 72.500h44M41 77.500h34" stroke="var(--ink)" stroke-width="3"/></g>
  <g fill="var(--p2)" stroke="var(--ink)" stroke-opacity=".18" stroke-width=".6"><path d="m22 1 17-7 4 8-17 8zM80-1l16 6-3 9-17-7z"/></g>`,
}

let drawn = 0

/** The markup of a Quest's drawing, 120 by 80 units. */
export function questArt(kind: QuestKind, year: number): string {
	drawn += 1
	const id = `quest-art-${drawn}`
	const ink = kind === 'follow' || kind === 'push' || kind === 'share-lineup'
	return `<svg viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><defs>${dots(id, ink ? 'a' : 'b')}</defs>${ART[kind](id, year)}</svg>`
}
