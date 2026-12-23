import { describe, expect, it } from 'vitest'

import { uncataloguedEvents } from './check-event-catalog.lib'

const CATALOG = `# Event catalogue

## Event catalogue

| Event name | Repository |
|---|---|
| \`onboarding.started\` | frontend |
| \`user.created\` | backend |

### Removed events

| Event name | Removed |
|---|---|
| \`old.event\` | 2026-01-01 |
`

describe('uncataloguedEvents', () => {
	it('names a constant the catalogue does not list', () => {
		const missing = uncataloguedEvents(
			{ OnboardingStarted: 'onboarding.started', New: 'new.event' },
			CATALOG,
		)

		expect(missing).toEqual([['New', 'new.event']])
	})

	it('accepts a listed event that no constant emits yet', () => {
		const missing = uncataloguedEvents(
			{ OnboardingStarted: 'onboarding.started' },
			CATALOG,
		)

		expect(missing).toEqual([])
	})

	it('does not count a removed event as listed', () => {
		expect(uncataloguedEvents({ Old: 'old.event' }, CATALOG)).toEqual([
			['Old', 'old.event'],
		])
	})

	it('fails when the table cannot be found', () => {
		expect(() => uncataloguedEvents({}, '# Something else')).toThrow('heading')
	})
})
