import { DI, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TileColorCustomAttribute } from '../../src/custom-attributes/tile-color'

function createAttribute<T>(Ctor: new (...args: any[]) => T) {
	const el = document.createElement('div')
	document.body.appendChild(el)

	const container = DI.createContainer()
	container.register(Registration.instance(INode, el))

	const sut = container.invoke(Ctor) as T
	return { sut, el }
}

describe('TileColorCustomAttribute', () => {
	let sut: TileColorCustomAttribute
	let el: HTMLElement

	beforeEach(() => {
		const result = createAttribute(TileColorCustomAttribute)
		sut = result.sut
		el = result.el
	})

	afterEach(() => {
		el.remove()
	})

	it('sets --_tile-color when value is non-empty', () => {
		sut.value = '#ff00aa'
		sut.bound()
		expect(el.style.getPropertyValue('--_tile-color')).toBe('#ff00aa')
	})

	it('removes --_tile-color when value is empty', () => {
		sut.value = '#ff00aa'
		sut.bound()
		sut.value = ''
		sut.valueChanged()
		expect(el.style.getPropertyValue('--_tile-color')).toBe('')
	})

	it('removes --_tile-color on detaching', () => {
		sut.value = '#abc'
		sut.bound()
		sut.detaching()
		expect(el.style.getPropertyValue('--_tile-color')).toBe('')
	})
})
