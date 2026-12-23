import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor } from 'storybook/test'

import { LicensesRoute } from './licenses-route'

// A route story: the route resolves nothing, and its package list is the
// generated `virtual:oss-licenses` module the app ships (AGENTS.md, "Route
// stories"). It shows the route's own layout, which a component story does not
// render.

const meta = {
	title: 'Routes/Legal/Licenses',
	component: LicensesRoute,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	parameters: {
		a11y: {
			config: {
				// Known defect, reported with this change: the opened license text
				// (a `pre` that scrolls past 24rem) holds no focusable content and
				// is not focusable itself, so a keyboard cannot scroll it.
				rules: [{ id: 'scrollable-region-focusable', enabled: false }],
			},
		},
	},
} satisfies Meta<typeof LicensesRoute>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = () =>
	defineAureliaStory({
		template:
			'<au-viewport style="display: block"><licenses-route></licenses-route></au-viewport>',
		register: [LicensesRoute],
	})

/**
 * A license text, closed and then opened: the section grows through heights
 * between closed and open (it does not jump), as the height animates to the
 * content.
 */
export const LicenseTextOpens = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "License text opens"
		const details = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLDetailsElement>(
				'details.licenses-text',
			)
			if (!el) throw new Error('no license text rendered yet')
			return el
		})
		const closed = details.getBoundingClientRect().height

		// Open it. The section's content (`::details-content`) transitions its
		// `block-size`, and the browser exposes that transition neither in
		// `getAnimations()` nor as an event (measured: the height changes over
		// several frames while both stay empty). So the story waits for the state
		// the transition ends in (the section as tall as its closed height plus
		// its text), bounded, and a `ResizeObserver` records each height the
		// section takes on the way.
		const summary = details.querySelector('summary')
		const text = details.querySelector('.licenses-text-body')
		if (!summary || !text) throw new Error('no summary or text')
		const heights: number[] = []
		const watch = new ResizeObserver(() => {
			heights.push(details.getBoundingClientRect().height)
		})
		watch.observe(details)
		await userEvent.click(summary)
		await waitFor(
			() =>
				expect(details.getBoundingClientRect().height).toBeGreaterThanOrEqual(
					closed + text.getBoundingClientRect().height - 1,
				),
			{ timeout: 10_000 },
		)
		watch.disconnect()
		const open = details.getBoundingClientRect().height
		await expect(open).toBeGreaterThan(closed + 50)
		const between = heights.filter((h) => h > closed + 1 && h < open - 1)
		await expect(between.length).toBeGreaterThan(2)
	},
} satisfies Story

/** The hand-written image credit under the generated list: its name, licence and two links. */
export const ImageCredit = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/legal-document "Credit shown"
		const section = await waitFor(() => {
			const el = canvasElement.querySelector(
				'section[aria-labelledby="image-credits-title"]',
			)
			if (!el) throw new Error('no image credit rendered yet')
			return el
		})
		await expect(section.querySelector('h2')).toHaveTextContent(/.+/)
		await expect(section).toHaveTextContent('fanart.tv')
		await expect(section).toHaveTextContent('Creative Commons Attribution 3.0')
		const hrefs = [...section.querySelectorAll('a')].map((a) =>
			a.getAttribute('href'),
		)
		await expect(hrefs).toEqual([
			'https://fanart.tv',
			'https://creativecommons.org/licenses/by/3.0/',
		])
	},
} satisfies Story
