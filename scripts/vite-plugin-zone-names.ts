import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import type { Plugin } from 'vite'

/**
 * `virtual:zone-names`: the time zone city names of the pinned CLDR release,
 * generated from the `cldr-dates-full` and `cldr-bcp47` packages whenever the
 * code that imports it is built or served, so only the names reach the bundle.
 *
 * The names are the ones the backend's `scripts/areas` writes to its
 * `time_zones` table from the same CLDR release (OpenSpec `globalize-venues`,
 * design Decision 14): a locale's own exemplar cities, and Japan for
 * Asia/Tokyo. Both packages must therefore stay at the CLDR release the
 * backend pins.
 */

const MODULE_ID = 'virtual:zone-names'
const RESOLVED_ID = `\0${MODULE_ID}`

/** The names that replace CLDR's exemplar city, as in the backend. */
const OVERRIDES = {
	en: { 'Asia/Tokyo': 'Japan' },
	ja: { 'Asia/Tokyo': '日本' },
}

const require = createRequire(import.meta.url)

/** One level of CLDR's zone tree: `Asia` → `Tokyo` → `exemplarCity`. */
interface ZoneNode {
	readonly [key: string]: ZoneNode | string
}

/** Exemplar city per IANA zone name, as a locale's JSON file lists them. */
function exemplarCities(locale: string): Map<string, string> {
	const file = require.resolve(
		`cldr-dates-full/main/${locale}/timeZoneNames.json`,
	)
	const data = JSON.parse(readFileSync(file, 'utf8'))
	const cities = new Map<string, string>()
	const walk = (node: ZoneNode, path: string[]): void => {
		for (const [key, value] of Object.entries(node)) {
			if (key === 'exemplarCity') cities.set(path.join('/'), value as string)
			else if (typeof value === 'object') walk(value, [...path, key])
		}
	}
	walk(data.main[locale].dates.timeZoneNames.zone, [])
	return cities
}

/**
 * The current IANA name per older ID CLDR still keys a renamed zone by:
 * `Asia/Calcutta` → `Asia/Kolkata`. CLDR never changes an ID it has published,
 * and a browser may report either name for its own zone.
 */
function renamedZones(): Record<string, string> {
	const data = JSON.parse(
		readFileSync(require.resolve('cldr-bcp47/bcp47/timezone.json'), 'utf8'),
	)
	const types = Object.values(data.keyword.u.tz) as {
		_alias?: string
		_iana?: string
	}[]
	return Object.fromEntries(
		types.flatMap(({ _alias, _iana }) =>
			_alias && _iana ? [[_alias.split(' ')[0], _iana]] : [],
		),
	)
}

/**
 * The names a locale gives itself, by the zone's current IANA name. The package's JSON also carries what a
 * locale inherits from CLDR's root locale (`und`), such as `São Paulo` in
 * English; the backend reads the locale's own file, so those are left out and
 * the zone is named from its IANA name (`Sao Paulo`).
 */
function ownNames(
	locale: 'en' | 'ja',
	renamed: Record<string, string>,
): Record<string, string> {
	const root = exemplarCities('und')
	const own = [...exemplarCities(locale)]
		.filter(([id, city]) => root.get(id) !== city)
		.map(([id, city]) => [renamed[id] ?? id, city])
	return { ...Object.fromEntries(own), ...OVERRIDES[locale] }
}

export function zoneNames(): Plugin {
	return {
		name: 'zone-names',
		resolveId: (id) => (id === MODULE_ID ? RESOLVED_ID : undefined),
		load(id) {
			if (id !== RESOLVED_ID) return undefined
			const renamed = renamedZones()
			return [
				`export const ZONE_NAMES_EN = ${JSON.stringify(ownNames('en', renamed))}`,
				`export const ZONE_NAMES_JA = ${JSON.stringify(ownNames('ja', renamed))}`,
				`export const RENAMED_ZONES = ${JSON.stringify(renamed)}`,
			].join('\n')
		},
	}
}
