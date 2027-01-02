import { INode, Registration } from 'aurelia'
import { beforeEach, describe, expect, it } from 'vitest'

import { GLYPHS } from '../../src/components/svg-icon/glyphs'
import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import { createTestContainer } from '../helpers/create-container'

/** `markup` as the browser writes it back. */
function parse(markup: string): string {
	const template = document.createElement('template')
	template.innerHTML = markup
	return template.innerHTML
}

describe('SvgIcon', () => {
	let sut: SvgIcon
	let hostElement: HTMLElement

	function create(
		name = 'home',
		size: 'sm' | 'md' | 'lg' | 'xl' = 'md',
	): SvgIcon {
		hostElement = document.createElement('svg-icon')
		const container = createTestContainer(
			Registration.instance(INode, hostElement),
		)
		container.register(SvgIcon)
		const instance = container.get(SvgIcon)
		instance.name = name
		instance.size = size
		return instance
	}

	beforeEach(() => {
		sut = create()
	})

	it('should have default size of md', () => {
		expect(sut.size).toBe('md')
	})

	it('should set data-size attribute on host element when bound', () => {
		sut.bound()
		expect(hostElement.dataset.size).toBe('md')
	})

	it('should update data-size attribute when size changes', () => {
		sut.bound()
		sut.sizeChanged('lg')
		expect(hostElement.dataset.size).toBe('lg')
	})

	it('should accept name bindable', () => {
		sut = create('check')
		expect(sut.name).toBe('check')
	})

	it('should set initial size on host from bound', () => {
		sut = create('home', 'xl')
		sut.bound()
		expect(hostElement.dataset.size).toBe('xl')
	})

	it('draws the glyph of its name, and only that one', () => {
		sut = create('check')
		sut.bound()

		const drawn = hostElement.querySelectorAll('svg')
		expect(drawn).toHaveLength(1)
		expect(drawn[0].outerHTML).toBe(parse(GLYPHS.check))
	})

	it('replaces the glyph when its name changes', () => {
		sut.bound()
		sut.nameChanged('check')

		expect(hostElement.innerHTML).toBe(parse(GLYPHS.check))
	})

	it('draws nothing for an unknown name', () => {
		sut.bound()
		sut.nameChanged('toString')

		expect(hostElement.childNodes).toHaveLength(0)
	})

	it('gives two icons of one name a glyph each', () => {
		sut.bound()
		const first = hostElement
		create('home').bound()

		expect(first.querySelector('svg')).not.toBeNull()
		expect(hostElement.innerHTML).toBe(first.innerHTML)
	})
})
