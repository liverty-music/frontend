import { bindable, INode, resolve } from 'aurelia'

import { GLYPHS } from './glyphs'

/** sm 16 px, md 20 px, lg 24 px (an icon that stands on its own), xl 40 px. */
export type SvgIconSize = 'sm' | 'md' | 'lg' | 'xl'

/** Each glyph drawn so far, parsed once; an icon shows a copy. */
const parsed = new Map<string, DocumentFragment>()

function glyph(name: string): DocumentFragment | null {
	const markup = Object.hasOwn(GLYPHS, name) ? GLYPHS[name] : undefined
	if (markup === undefined) return null
	let content = parsed.get(name)
	if (!content) {
		const template = document.createElement('template')
		template.innerHTML = markup
		content = template.content
		parsed.set(name, content)
	}
	return document.importNode(content, true)
}

/**
 * Draws one icon of `glyphs.ts`; an unknown name draws nothing. The glyph is
 * put in by hand, not by a `switch` in the template: Aurelia makes a controller
 * for every `case`, so each icon on a screen paid for all 54.
 */
export class SvgIcon {
	@bindable public name = ''
	// Unset, the icon is as large as the text around it (1em).
	@bindable public size?: SvgIconSize

	private readonly element = resolve(INode) as HTMLElement

	public bound(): void {
		this.nameChanged(this.name)
		this.sizeChanged(this.size)
	}

	public nameChanged(name: string): void {
		const content = glyph(name)
		this.element.replaceChildren(...(content ? [content] : []))
	}

	public sizeChanged(newVal: SvgIconSize | undefined): void {
		if (newVal) {
			this.element.dataset.size = newVal
		} else {
			delete this.element.dataset.size
		}
	}
}
