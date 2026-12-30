import { describe, expect, it } from 'vitest'

import { emailCodeOf } from './email-verification'

describe('emailCodeOf', () => {
	it.each([
		['123456', '123456'],
		[' 123 456 ', '123456'],
		['123-456', '123456'],
		['１２３４５６', '123456'],
		['1234567', '123456'],
		['ab', ''],
	])('reads %j as %j', (input, code) => {
		expect(emailCodeOf(input)).toBe(code)
	})
})
