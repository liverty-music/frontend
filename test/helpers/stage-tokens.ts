/**
 * Defines the stage colour tokens on the document, as `tokens.css` does in the
 * app, for a spec that draws a share image (`readStageColors` throws without them).
 */
export function defineStageTokens(): void {
	const style = document.documentElement.style
	style.setProperty('--color-stage-home', 'oklch(72% 0.2 55deg)')
	style.setProperty('--color-stage-near', 'oklch(75% 0.18 195deg)')
	style.setProperty('--color-stage-away', 'oklch(68% 0.25 330deg)')
}
