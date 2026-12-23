// @vitest-environment node

import { describe, expect, it } from 'vitest'

import { codeToHome, displayName, translationKey } from './user'

describe('codeToHome', () => {
	it('decomposes Japanese prefecture code', () => {
		expect(codeToHome('JP-13')).toEqual({ countryCode: 'JP', level1: 'JP-13' })
	})

	it('decomposes US state code', () => {
		expect(codeToHome('US-CA')).toEqual({ countryCode: 'US', level1: 'US-CA' })
	})

	it('handles short code without hyphen', () => {
		expect(codeToHome('JP')).toEqual({ countryCode: 'JP', level1: 'JP' })
	})
})

describe('displayName', () => {
	// @spec components/infrastructure/fan/web/global/i18n "Display admin_area in venue detail"
	it('returns Japanese name by default', () => {
		expect(displayName('JP-13')).toBe('東京都')
	})

	it('returns English name when specified', () => {
		expect(displayName('JP-13', 'en')).toBe('Tokyo')
	})

	// @spec components/infrastructure/fan/web/global/i18n "A venue outside Japan"
	it.each([
		['KR-41', '韓国', 'South Korea'],
		['TW-TPE', '台湾', 'Taiwan'],
	])('names the country of %s', (code, ja, en) => {
		expect(displayName(code, 'ja')).toBe(ja)
		expect(displayName(code, 'en')).toBe(en)
	})

	it('never returns a code it has no name for', () => {
		expect(displayName('XX-99')).toBe('')
		expect(displayName('nonsense')).toBe('')
	})
})

describe('translationKey', () => {
	it('returns key for known prefecture code', () => {
		expect(translationKey('JP-13')).toBe('tokyo')
		expect(translationKey('JP-40')).toBe('fukuoka')
	})

	it('has no key for a code outside Japan', () => {
		expect(translationKey('US-CA')).toBeNull()
	})
})
