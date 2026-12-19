import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The fan app's web app manifest, as served from `public/`: what Chrome's richer
 * install dialog needs from it, and the words the app-shell spec sets.
 */

const CAPABILITY = 'components/infrastructure/fan/web/global/app-shell'

const DESCRIPTION =
	'ホーム画面からワンタップで、好きなアーティストの新着ライブをすぐチェック。公式サイトや SNS のパトロールはもう終わり。Liverty Music が追う。あなたは行くだけ。'

/** In the order the dialog shows them: Discovery, Timetable, Notifications. */
const LABELS = [
	'気になるアーティストをタップしてフォロー。好きなアーティストがどんどん見つかる',
	'好きなアーティストのライブがタイムテーブルに集合。HOME・NEAR・AWAY で遠征もひと目でわかる',
	'新着ライブはすぐお知らせ。もうライブは見逃さない',
]

interface Screenshot {
	src: string
	sizes: string
	type: string
	form_factor: string
	label: string
}

// Vitest runs from the frontend root.
const publicFile = (path: string) => readFileSync(resolve('public', `.${path}`))

const manifest = JSON.parse(
	publicFile('/manifest.webmanifest').toString('utf8'),
) as { description: string; screenshots: Screenshot[] }

/** The pixel size a PNG file states in its header chunk. */
function pngSize(file: Buffer): { width: number; height: number } {
	const signature = file.subarray(0, 8).toString('hex')
	if (signature !== '89504e470d0a1a0a') throw new Error('not a PNG file')
	return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) }
}

const images = manifest.screenshots.map((screenshot) => ({
	...screenshot,
	size: pngSize(publicFile(screenshot.src)),
}))

describe('web app manifest: install dialog', () => {
	it(`@spec ${CAPABILITY} "Every screenshot meets the browser's limits"`, () => {
		expect(images).toHaveLength(3)
		for (const { sizes, type, form_factor, label, size } of images) {
			expect(sizes).toBe('824x1830')
			expect(`${size.width}x${size.height}`).toBe(sizes)
			expect(type).toBe('image/png')
			expect(form_factor).toBe('narrow')
			expect(label.trim()).not.toBe('')
		}
	})

	// https://web.dev/articles/web-apps/richer-install-ui
	it("stays within Chrome's rules for the richer install dialog", () => {
		expect(images.length).toBeLessThanOrEqual(8)
		const ratios = new Set(images.map(({ size }) => size.width / size.height))
		expect(ratios.size).toBe(1)
		for (const { size } of images) {
			const short = Math.min(size.width, size.height)
			const long = Math.max(size.width, size.height)
			expect(short).toBeGreaterThanOrEqual(320)
			expect(long).toBeLessThanOrEqual(3840)
			expect(long / short).toBeLessThanOrEqual(2.3)
		}
		// Past about 324 characters the dialog cuts the description.
		expect(manifest.description.length).toBeLessThanOrEqual(324)
	})

	// What Chrome's own install dialog renders from this manifest is visible only
	// in Chrome for Android; the words and the order it is given are asserted here.
	it(`@spec ${CAPABILITY} "Installing from the install banner on an Android phone" says what the spec sets, in the order of the screens`, () => {
		expect(manifest.description).toBe(DESCRIPTION)
		expect(manifest.screenshots.map((s) => s.label)).toEqual(LABELS)
	})
})
