import { globSync, readFileSync } from 'node:fs'

import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, Registration } from 'aurelia'
import { describe, expect, it } from 'vitest'

import { actionFailure } from '../../src/failure/action-failure'
import { IFailureSnack } from '../../src/failure/failure-snack'
import { createTestContainer } from '../helpers/create-container'
import { createMockEventAggregator } from '../helpers/mock-snack'

/** Where an error snack may be made. */
const ALLOWED = [
	'src/failure/expired-sign-in.ts',
	'src/failure/failure-snack.ts',
	// The bridge of the e2e tests, left out of the production build.
	'src/main.ts',
]

describe('FailureSnack', () => {
	it('publishes one error snack with what failed and why', () => {
		const ea = createMockEventAggregator()
		const sut = createTestContainer(
			Registration.instance(IEventAggregator, ea),
		).get(IFailureSnack)

		sut.show(
			'discovery.followFailed',
			new ConnectError('down', Code.DeadlineExceeded),
			{ params: { name: 'Vaundy' }, replaceKey: 'follow' },
		)

		expect(ea.published).toHaveLength(1)
		const [snack] = ea.published
		expect(snack.severity).toBe('error')
		expect(snack.message).toBe('discovery.followFailed name=Vaundy')
		expect(snack.detail).toBe('failure.noAnswer.title')
		expect(snack.replaceKey).toBe('follow')
	})

	// @spec components/infrastructure/fan/web/global/error-messages "An action fails after its sheet was closed"
	it('shows a failure beside the button while its sheet is open, and tells it in a snack after', () => {
		const ea = createMockEventAggregator()
		const sut = createTestContainer(
			Registration.instance(IEventAggregator, ea),
		).get(IFailureSnack)
		const failure = actionFailure('displayName.saveFailed')

		expect(sut.beside(true, failure)).toBe(failure)
		expect(ea.published).toEqual([])

		expect(sut.beside(false, failure)).toBeNull()
		expect(ea.published.map((snack) => snack.message)).toEqual([
			'displayName.saveFailed',
		])
	})

	it('is the only place of the fan app that makes an error snack', () => {
		const files = globSync('src/**/*.ts').filter(
			(file) => !/\.(spec|stories)\.ts$/.test(file),
		)
		expect(files).toEqual(expect.arrayContaining(ALLOWED))
		const elsewhere = files.filter(
			(file) =>
				!ALLOWED.includes(file) &&
				/new Snack\([^;]*?['"]error['"]/s.test(readFileSync(file, 'utf8')),
		)
		expect(elsewhere).toEqual([])
	})
})
