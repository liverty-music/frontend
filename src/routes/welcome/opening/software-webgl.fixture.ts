/**
 * Lets the opening film be drawn where only software draws WebGL, as in CI:
 * the app refuses such a context, because it stalls the page. Runs in the page
 * (`page.addInitScript(allowSoftwareWebgl)` too), so it uses nothing outside
 * itself. Returns a function that puts the browser back.
 */
export function allowSoftwareWebgl(): () => void {
	const getContext = HTMLCanvasElement.prototype.getContext
	const getParameter = WebGL2RenderingContext.prototype.getParameter
	HTMLCanvasElement.prototype.getContext = function (
		this: HTMLCanvasElement,
		type: string,
		options?: Record<string, unknown>,
	) {
		return getContext.call(
			this,
			type,
			options && { ...options, failIfMajorPerformanceCaveat: false },
		)
	} as typeof getContext
	WebGL2RenderingContext.prototype.getParameter = function (name) {
		// UNMASKED_RENDERER_WEBGL
		return name === 0x9246 ? 'test GPU' : getParameter.call(this, name)
	}
	return () => {
		HTMLCanvasElement.prototype.getContext = getContext
		WebGL2RenderingContext.prototype.getParameter = getParameter
	}
}
