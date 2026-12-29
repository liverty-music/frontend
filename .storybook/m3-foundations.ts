import { expect } from 'storybook/test'
import { page } from 'vitest/browser'

import { composite, contrast } from './contrast'

import sharedTokens from '../shared/styles/m3-sys.css?raw'

/**
 * Checks of the shared Material 3 foundations (shared/styles/m3-sys.css and
 * m3-typescale.css), run by a Foundations story in each app so that both the
 * fan app and the organizer console are verified with their own tokens.
 */

/** Markup of the type style samples, on the app's surface. */
export const TYPE_SAMPLES = `
	<div style="display:grid; gap:8px; padding:16px; background:var(--md-sys-color-surface); color:var(--md-sys-color-on-surface)">
		<p class="md-typescale-title-large" data-sample="title-large">Title large 公演の詳細</p>
		<p class="md-typescale-label-large" data-sample="label-large">Label large</p>
		<p class="md-typescale-label-large-emphasized" data-sample="label-large-emphasized">Label large emphasized</p>
		<p class="md-typescale-body-large" data-sample="body-large">Body large 本文</p>
	</div>
`

/** Markup of the elevation samples: two surfaces at level 2, and each level. */
export const ELEVATION_SAMPLES = `
	<div style="display:flex; flex-wrap:wrap; gap:24px; padding:24px; background:var(--md-sys-color-surface); color:var(--md-sys-color-on-surface)">
		<div data-level="2" style="padding:16px; background:var(--md-sys-color-surface-container); box-shadow:var(--md-sys-elevation-level2)">Menu</div>
		<div data-level="2" style="padding:16px; background:var(--md-sys-color-surface-container); box-shadow:var(--md-sys-elevation-level2)">Floating button</div>
		${[1, 3, 4, 5]
			.map(
				(level) =>
					`<div data-level="${level}" style="padding:16px; background:var(--md-sys-color-surface-container); box-shadow:var(--md-sys-elevation-level${level})">Level ${level}</div>`,
			)
			.join('')}
	</div>
`

/** The spacing steps both apps define, with their size in px. */
const SPACE_STEPS = {
	'3xs': 4,
	'2xs': 8,
	xs: 12,
	s: 16,
	m: 24,
	l: 32,
	xl: 48,
} as const

/**
 * One box per spacing step, each padded by that step. `extra` lists the steps
 * only one app defines, with their size in px.
 */
export const spacingSamples = (extra: Record<string, number> = {}): string => `
	<div style="display:grid; gap:4px; padding:16px; background:var(--md-sys-color-surface); color:var(--md-sys-color-on-surface)">
		${Object.keys({ ...SPACE_STEPS, ...extra })
			.map(
				(step) =>
					`<div data-space="${step}" style="padding-inline-start:var(--space-${step}); background:var(--md-sys-color-surface-container)">${step}</div>`,
			)
			.join('')}
	</div>
`

/**
 * Every spacing step is the same number of px in a narrow and a wide window.
 * `extra` is the same as for `spacingSamples`.
 */
export async function expectSpacingAtAnyWidth(
	root: ParentNode,
	extra: Record<string, number> = {},
): Promise<void> {
	const steps: Record<string, number> = { ...SPACE_STEPS, ...extra }
	const { innerWidth, innerHeight } = window
	try {
		for (const width of [360, 1280]) {
			await page.viewport(width, 800)
			for (const [step, px] of Object.entries(steps)) {
				const box = root.querySelector<HTMLElement>(`[data-space="${step}"]`)
				if (!box) throw new Error(`No spacing sample ${step}`)
				expect(
					getComputedStyle(box).paddingInlineStart,
					`--space-${step} at ${width} px`,
				).toBe(`${px}px`)
			}
		}
	} finally {
		await page.viewport(innerWidth, innerHeight)
	}
}

const sample = (root: ParentNode, name: string): HTMLElement => {
	const element = root.querySelector<HTMLElement>(`[data-sample="${name}"]`)
	if (!element) throw new Error(`No type sample ${name}`)
	return element
}

/**
 * The Material 3 type styles: size, line height, medium (Japanese) line height,
 * weight and tracking, in px.
 */
const TYPE_STYLES: Record<string, [number, number, number, number, number]> = {
	'display-large': [57, 64, 73, 400, -0.25],
	'display-medium': [45, 52, 56, 400, 0],
	'display-small': [36, 44, 47, 400, 0],
	'headline-large': [32, 40, 42, 400, 0],
	'headline-medium': [28, 36, 38, 400, 0],
	'headline-small': [24, 32, 35, 400, 0],
	'title-large': [22, 28, 31, 400, 0],
	'title-medium': [16, 24, 27, 500, 0.15],
	'title-small': [14, 20, 23, 500, 0.1],
	'body-large': [16, 24, 27, 400, 0.5],
	'body-medium': [14, 20, 23, 400, 0.25],
	'body-small': [12, 16, 18, 400, 0.4],
	'label-large': [14, 20, 23, 500, 0.1],
	'label-medium': [12, 16, 18, 500, 0.5],
	'label-small': [11, 16, 18, 500, 0.5],
}

/**
 * Text in each type style class of `root` computes to the table's values, on
 * the small line height in English and the medium one in Japanese.
 */
export function expectTypeStyleTable(root: ParentNode & Node): void {
	const box = document.createElement('div')
	box.innerHTML = Object.keys(TYPE_STYLES)
		.map((name) => `<p class="md-typescale-${name}">Aa あ</p>`)
		.join('')
	;(root instanceof Document ? root.body : root).appendChild(box)
	const html = document.documentElement
	const before = html.lang
	try {
		for (const lang of ['en', 'ja']) {
			html.lang = lang
			for (const [name, row] of Object.entries(TYPE_STYLES)) {
				const [size, line, mediumLine, weight, tracking] = row
				const el = box.querySelector(`.md-typescale-${name}`)
				if (!el) throw new Error(`no ${name}`)
				const style = getComputedStyle(el)
				expect(
					[
						Number.parseFloat(style.fontSize),
						Number.parseFloat(style.lineHeight),
						Number(style.fontWeight),
						// Computed `normal` is a tracking of 0.
						Number.parseFloat(style.letterSpacing) || 0,
					],
					`${name} (${lang})`,
				).toEqual([size, lang === 'ja' ? mediumLine : line, weight, tracking])
			}
		}
	} finally {
		html.lang = before
		box.remove()
	}
}

/**
 * With motion reduced, every duration token that drives movement computes to
 * 0 ms and the effects spring, which drives opacity and colour, to 100 ms.
 */
export function expectReducedMotionDurations(element: Element): void {
	const movement = [
		...[1, 2, 3, 4].flatMap((n) => [
			`short${n}`,
			`medium${n}`,
			`long${n}`,
			`extra-long${n}`,
		]),
		'spring-spatial',
		'spring-spatial-fast',
		'spring-spatial-slow',
	].map((name) =>
		name.startsWith('spring')
			? `--md-sys-motion-${name}-duration`
			: `--md-sys-motion-duration-${name}`,
	)
	for (const name of movement) {
		expect(computed(element, name), name).toBe('0ms')
	}
	expect(computed(element, '--md-sys-motion-spring-effects-duration')).toBe(
		'100ms',
	)
}

/** Title-large is 22 px on a 28 px line at a narrow and a wide window. */
export async function expectTitleAtAnyWidth(root: ParentNode): Promise<void> {
	// The window size stays with the browser tab for the stories that run after
	// this one, so it goes back to what it was.
	const { innerWidth, innerHeight } = window
	try {
		for (const width of [360, 1280]) {
			await page.viewport(width, 800)
			const style = getComputedStyle(sample(root, 'title-large'))
			expect(style.fontSize, `at ${width} px`).toBe('22px')
			expect(style.lineHeight, `at ${width} px`).toBe('28px')
		}
	} finally {
		await page.viewport(innerWidth, innerHeight)
	}
}

/** The emphasized style has the same size and line, one weight step heavier. */
export function expectEmphasizedOneStepHeavier(root: ParentNode): void {
	const regular = getComputedStyle(sample(root, 'label-large'))
	const emphasized = getComputedStyle(sample(root, 'label-large-emphasized'))
	expect(emphasized.fontSize).toBe(regular.fontSize)
	expect(emphasized.lineHeight).toBe(regular.lineHeight)
	expect(regular.fontWeight).toBe('500')
	expect(emphasized.fontWeight).toBe('600')
}

/**
 * Body-large follows the browser's default text size. The browser setting
 * sets the root element's font size, so the story sets that to 20 px.
 */
export function expectLargerBrowserTextSize(root: ParentNode): void {
	const html = document.documentElement
	const before = html.style.fontSize
	try {
		html.style.fontSize = '20px'
		expect(getComputedStyle(sample(root, 'body-large')).fontSize).toBe('20px')
	} finally {
		html.style.fontSize = before
	}
}

/**
 * Material 3 elevation levels 1 to 5 (1, 3, 6, 8 and 12 dp): a key shadow at
 * 30 % and an ambient shadow at 15 % of the app's shadow colour, as
 * `[x, y, blur, spread]` in px.
 */
const LEVELS: Record<number, [number[], number[]]> = {
	1: [
		[0, 1, 2, 0],
		[0, 1, 3, 1],
	],
	2: [
		[0, 1, 2, 0],
		[0, 2, 6, 2],
	],
	3: [
		[0, 1, 3, 0],
		[0, 4, 8, 3],
	],
	4: [
		[0, 2, 3, 0],
		[0, 6, 10, 4],
	],
	5: [
		[0, 4, 4, 0],
		[0, 8, 12, 6],
	],
}

/** The computed shadow of the Material 3 definition of `level`, in `root`. */
function expectedShadow(root: ParentNode, level: number): string {
	const shade = (alpha: number) =>
		`color-mix(in oklch, var(--md-sys-color-shadow) ${alpha}%, transparent)`
	const [key, ambient] = LEVELS[level]
	const probe = document.createElement('div')
	probe.style.boxShadow = [
		`${key.map((px) => `${px}px`).join(' ')} ${shade(30)}`,
		`${ambient.map((px) => `${px}px`).join(' ')} ${shade(15)}`,
	].join(', ')
	;(root instanceof Document ? root.body : root).append(probe)
	const shadow = getComputedStyle(probe).boxShadow
	probe.remove()
	return shadow
}

/**
 * Each surface casts the shadow Material 3 defines for its level, so the menu
 * and the floating button at level 2 cast the same one.
 */
export function expectNamedElevationLevels(root: ParentNode): void {
	const surfaces = [...root.querySelectorAll<HTMLElement>('[data-level]')]
	expect(surfaces).toHaveLength(6)
	for (const surface of surfaces) {
		const level = Number(surface.dataset.level)
		expect(getComputedStyle(surface).boxShadow, `level ${level}`).toBe(
			expectedShadow(root, level),
		)
	}
}

/** Custom properties a stylesheet declares, with whitespace collapsed. */
function declared(css: string): Map<string, string> {
	return new Map(
		[...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
			m[1],
			m[2]
				.replace(/\s+/g, ' ')
				.replace(/\(\s/g, '(')
				.replace(/\s\)/g, ')')
				.trim(),
		]),
	)
}

/** The value `name` computes to on `element`, whitespace collapsed. */
function computed(element: Element, name: string): string {
	return getComputedStyle(element)
		.getPropertyValue(name)
		.replace(/\s+/g, ' ')
		.replace(/\(\s/g, '(')
		.replace(/\s\)/g, ')')
		.trim()
}

/**
 * Every state and motion token of the shared file computes, in this app, to
 * the value the shared file declares; with motion reduced, to its reduced
 * value. So an edit there reaches the app with no other edit.
 */
export function expectSharedStateAndMotion(element: Element): void {
	const reducedAt = sharedTokens.indexOf('@media (prefers-reduced-motion')
	const tokens = declared(sharedTokens.slice(0, reducedAt))
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
		for (const [name, value] of declared(sharedTokens.slice(reducedAt))) {
			tokens.set(name, value)
		}
	}
	const names = [...tokens.keys()].filter((name) =>
		/^--md-sys-(state|motion)-/.test(name),
	)
	expect(names.length).toBeGreaterThan(20)
	for (const name of names) {
		expect(computed(element, name), name).toBe(tokens.get(name))
	}
}

/** The app's surface colour is the one its own token file declares. */
export function expectOwnSurface(element: Element, appTokens: string): void {
	const own = declared(appTokens).get('--md-sys-color-surface')
	expect(own).toBeTruthy()
	expect(computed(element, '--md-sys-color-surface')).toBe(own)
}

/** The surface tiers both apps define, lowest to highest, and the page. */
const TIERS = [
	'surface',
	'surface-container-low',
	'surface-container',
	'surface-container-high',
	'surface-container-highest',
]

/**
 * Markup of the contrast samples: on each surface tier, a line of secondary
 * text and a box drawn with each boundary role.
 */
export const CONTRAST_SAMPLES = `
	<div style="display:grid; gap:4px; padding:16px; background:var(--md-sys-color-surface)">
		${TIERS.map(
			(tier) => `
			<div data-tier="${tier}" style="display:flex; gap:8px; align-items:center; padding:8px; background:var(--md-sys-color-${tier})">
				<p data-role="on-surface-variant" class="md-typescale-body-medium" style="color:var(--md-sys-color-on-surface-variant)">${tier} 補足テキスト</p>
				<span data-role="outline" style="inline-size:24px; block-size:24px; border:1px solid var(--md-sys-color-outline)"></span>
				<span data-role="outline-variant" style="inline-size:24px; block-size:24px; border:1px solid var(--md-sys-color-outline-variant)"></span>
			</div>`,
		).join('')}
	</div>
`

/** The roles the system's more-contrast setting raises. */
const RAISED = [
	'--md-sys-color-on-surface-variant',
	'--md-sys-color-outline',
	'--md-sys-color-outline-variant',
]

/**
 * With more contrast (the browser context of the `storybook-more-contrast`
 * project), secondary text reaches 7:1 and boundaries 4.5:1 on every tier.
 * Without it, the raised roles keep the regular values `appTokens` declares
 * outside its `prefers-contrast: more` block. `moreContrast` is the
 * project's global, so a context that fails to emulate the setting fails
 * here instead of passing on the other branch.
 */
export function expectContrastLevel(
	root: ParentNode,
	appTokens: string,
	moreContrast: unknown,
): void {
	const more = matchMedia('(prefers-contrast: more)').matches
	if (import.meta.env.MODE === 'test') {
		expect(typeof moreContrast).toBe('boolean')
		expect(more).toBe(moreContrast)
	}
	const tiers = [...root.querySelectorAll<HTMLElement>('[data-tier]')]
	expect(tiers.length).toBe(TIERS.length)
	if (more) {
		for (const tier of tiers) {
			const surface = getComputedStyle(tier).backgroundColor
			const ratio = (role: string, prop: 'color' | 'borderTopColor') => {
				const el = tier.querySelector<HTMLElement>(`[data-role="${role}"]`)
				if (!el) throw new Error(`no ${role} sample`)
				return contrast(
					composite(surface, getComputedStyle(el)[prop]),
					composite(surface),
				)
			}
			const name = tier.dataset.tier
			expect(ratio('on-surface-variant', 'color'), name).toBeGreaterThanOrEqual(
				7,
			)
			expect(ratio('outline', 'borderTopColor'), name).toBeGreaterThanOrEqual(
				4.5,
			)
			expect(
				ratio('outline-variant', 'borderTopColor'),
				name,
			).toBeGreaterThanOrEqual(4.5)
		}
	} else {
		const start = appTokens.indexOf('@media (prefers-contrast: more)')
		expect(start).toBeGreaterThan(-1)
		const regular = declared(appTokens.slice(0, start))
		for (const name of RAISED) {
			expect(computed(tiers[0], name), name).toBe(regular.get(name))
		}
	}
}
