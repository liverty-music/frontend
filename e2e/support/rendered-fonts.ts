import type { Page } from '@playwright/test'

export interface PlatformFont {
	familyName: string
	/** A web font, not one installed on the device. */
	isCustomFont: boolean
	glyphCount: number
}

/**
 * The fonts that drew the text of the element matching `selector` and of what is
 * inside it. Chromium only: its DevTools protocol alone reports them.
 *
 * The element has to stay where it is while this reads it: the protocol names it
 * by a node id, which ends when the element is removed or moved. Wait for the
 * screen's own signal that it has settled first.
 */
export async function renderedFonts(
	page: Page,
	selector: string,
): Promise<PlatformFont[]> {
	const cdp = await page.context().newCDPSession(page)
	await cdp.send('DOM.enable')
	await cdp.send('CSS.enable')
	const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
	const { nodeId } = await cdp.send('DOM.querySelector', {
		nodeId: root.nodeId,
		selector,
	})
	// The protocol answers "no match" with the id 0.
	if (nodeId === 0) throw new Error(`no element ${selector}`)
	const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
	await cdp.detach()
	// The variable Noto Sans JP names itself after its default instance
	// ("Noto Sans JP Thin"); every weight is the same family.
	return (fonts as PlatformFont[]).map((f) => ({
		...f,
		familyName: f.familyName.startsWith('Noto Sans JP')
			? 'Noto Sans JP'
			: f.familyName,
	}))
}
