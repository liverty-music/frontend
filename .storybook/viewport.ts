const SIZE_REPORT_DEADLINE_MS = 10_000

/**
 * Resolves once the browser has reported the window's current size to the
 * resize observers made so far, those of the story's components included: a
 * new observer gets its first notification in a rendering step, after theirs.
 */
function sizeReported(): Promise<void> {
	return new Promise((resolve, reject) => {
		const observer = new ResizeObserver(() => {
			clearTimeout(timer)
			observer.disconnect()
			resolve()
		})
		const timer = setTimeout(() => {
			observer.disconnect()
			reject(
				new Error(
					`no resize observation within ${SIZE_REPORT_DEADLINE_MS} ms: the browser has not rendered at the window's new size`,
				),
			)
		}, SIZE_REPORT_DEADLINE_MS)
		observer.observe(document.documentElement)
	})
}

/**
 * `page.viewport`, resolved only once the story has been told the size.
 * `page.viewport` alone can resolve before the story's frame has rendered at
 * it. Layout read then is already at that size, but resize observers and
 * `resize` listeners hear of a size only in a rendering step: a window widened
 * and put back with none in between leaves a component that never learned it
 * was wide, and so is not told that it is narrow again.
 */
async function setViewport(width: number, height: number): Promise<void> {
	const { page } = await import('vitest/browser')
	await page.viewport(width, height)
	await sizeReported()
}

/**
 * Runs `check` with the browser window at `width` px, then puts the window
 * back: the size stays with the browser tab for the stories that run after.
 *
 * Only while Vitest runs the story; in the Storybook UI the window is left
 * as it is and `check` runs at whatever width it has. `vitest/browser` is
 * imported only inside the test branch, as in `screenshot.ts`.
 */
export async function atWidth(
	width: number,
	check: () => Promise<void>,
): Promise<void> {
	if (import.meta.env.MODE !== 'test') {
		await check()
		return
	}
	const { innerWidth, innerHeight } = window
	try {
		await setViewport(width, innerHeight)
		await check()
	} finally {
		await setViewport(innerWidth, innerHeight)
	}
}

/**
 * Runs `check` with the browser window at `width` × `height` px, then puts
 * the window back, as `atWidth` does for the width alone.
 */
export async function atSize(
	width: number,
	height: number,
	check: () => Promise<void>,
): Promise<void> {
	if (import.meta.env.MODE !== 'test') {
		await check()
		return
	}
	const { innerWidth, innerHeight } = window
	try {
		await setViewport(width, height)
		await check()
	} finally {
		await setViewport(innerWidth, innerHeight)
	}
}
