import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'

import { actionFailure } from '../../src/failure/action-failure'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'

const SPEC = 'components/infrastructure/fan/web/global/error-messages'

describe('actionFailure', () => {
	it('takes the second line from the cause', () => {
		const refused = new ConnectError('slow down', Code.ResourceExhausted)
		expect(actionFailure('myArtists.failedHype', refused)).toEqual({
			what: 'myArtists.failedHype',
			params: undefined,
			reason: 'failure.tooMany.title',
		})
	})

	it(`@spec ${SPEC} "The service fails"`, () => {
		const broken = new ConnectError('boom', Code.Internal)
		// Not the page error's title, which speaks of showing content.
		expect(actionFailure('myArtists.failedHype', broken).reason).toBe(
			'failure.service.reason',
		)
		expect(ja.myArtists.failedHype).toBe('Hype を変更できませんでした')
		expect(ja.failure.service.reason).toBe('サービスに不具合が起きています')
		expect(en.failure.service.reason).toBe('Something is wrong on our side')
	})

	it(`@spec ${SPEC} "The device refuses"`, () => {
		const refused = new DOMException('Permission denied', 'NotAllowedError')
		expect(actionFailure('sharePreview.shareFailed', refused)).toEqual({
			what: 'sharePreview.shareFailed',
			params: undefined,
			reason: null,
		})
		expect(ja.sharePreview.shareFailed).toBe('シェアできませんでした')
	})

	it('gives no cause for a refusal the operation knows', () => {
		expect(actionFailure('followLimit.dailyCap').reason).toBeNull()
	})
})
