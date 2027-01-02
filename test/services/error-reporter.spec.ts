import { DI, ILogger, Registration } from 'aurelia'
import { buildErrorPropertiesBuilder } from 'posthog-js/lib/src/posthog-exceptions'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { filterAnalyticsEvent } from '../../src/lib/analytics/error-report-filter'
import {
	ErrorReporter,
	IErrorReporter,
} from '../../src/services/error-reporter'
import {
	recordRpcFailureStep,
	rememberRpcSpan,
	setRpcFailureStepSink,
} from '../../src/services/rpc-failure-trace'
import { createMockLogger } from '../helpers/mock-logger'

const REPORT_SPEC = 'components/infrastructure/fan/web/global/error-report'

describe('ErrorReporter', () => {
	let sut: ErrorReporter
	let analytics: {
		captureException: ReturnType<typeof vi.fn>
		addExceptionStep: ReturnType<typeof vi.fn>
	}

	beforeEach(() => {
		analytics = {
			captureException: vi.fn(),
			addExceptionStep: vi.fn(),
		}
		const container = DI.createContainer()
		container.register(
			Registration.instance(ILogger, createMockLogger()),
			Registration.instance(IAnalyticsService, analytics),
			ErrorReporter,
		)
		sut = container.get(IErrorReporter)
	})

	afterEach(() => {
		setRpcFailureStepSink(null)
		window.history.replaceState(null, '', '/')
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	describe('error report', () => {
		it(`@spec ${REPORT_SPEC} "Error is reported with its steps"`, () => {
			window.history.replaceState(null, '', '/timetable')
			sut.addBreadcrumb('navigation', 'timetable')
			window.history.replaceState(null, '', '/concerts/e-1')
			sut.addBreadcrumb('navigation', 'events/:id')
			const err = new Error('boom')

			sut.captureError(err, 'unhandled_error')

			expect(analytics.addExceptionStep.mock.calls).toEqual([
				// No route: a path such as /concerts/e-1 holds an id.
				['timetable', { type: 'navigation' }],
				['events/:id', { type: 'navigation' }],
			])
			expect(analytics.captureException).toHaveBeenCalledOnce()
			const [value, props] = analytics.captureException.mock.calls[0]
			expect(value).toBe(err)
			expect(props).toEqual({
				error_source: 'unhandled_error',
				has_ref: false,
			})
		})

		it(`@spec ${REPORT_SPEC} "An error that is caught twice"`, () => {
			const err = new TypeError('Failed to fetch dynamically imported module')
			sut.captureError(err, 'router_navigation_error')
			sut.captureError(err, 'unhandled_rejection')

			expect(analytics.captureException).toHaveBeenCalledOnce()
			expect(analytics.captureException.mock.calls[0]?.[1]).toMatchObject({
				error_source: 'router_navigation_error',
			})

			// Another error of the same kind is a failure of its own.
			sut.captureError(new TypeError(err.message), 'unhandled_rejection')
			expect(analytics.captureException).toHaveBeenCalledTimes(2)
		})

		it('states that a ref key was present without its value', () => {
			window.history.replaceState(null, '', '/concerts/e-1?ref=member-a')

			sut.captureError(new Error('boom'))

			const [, props] = analytics.captureException.mock.calls[0]
			expect(props.has_ref).toBe(true)
			expect(JSON.stringify(props)).not.toContain('member-a')
		})

		it(`@spec ${REPORT_SPEC} "Failed request carries its trace ID"`, () => {
			const err = new Error('internal')
			rememberRpcSpan(err, {
				traceId: '0af7651916cd43dd8448eb211c80319c',
				spanId: 'b7ad6b7169203331',
			})
			// The transport's step for the same failure.
			recordRpcFailureStep('ArtistService/Follow Internal')

			sut.captureError(err, 'unhandled_rejection')

			const [, props] = analytics.captureException.mock.calls[0]
			expect(props).toMatchObject({
				$trace_id: '0af7651916cd43dd8448eb211c80319c',
				$span_id: 'b7ad6b7169203331',
			})
			expect(analytics.addExceptionStep).toHaveBeenCalledWith(
				'ArtistService/Follow Internal',
				{ type: 'rpc' },
			)
		})

		it('finds the trace ID on the cause of a wrapping error', () => {
			const rpcErr = new Error('internal')
			rememberRpcSpan(rpcErr, { traceId: 't-1', spanId: 's-1' })

			sut.captureError(new Error('load failed', { cause: rpcErr }))

			const [, props] = analytics.captureException.mock.calls[0]
			expect(props.$trace_id).toBe('t-1')
		})

		it(`@spec ${REPORT_SPEC} "Error with a cause"`, () => {
			const err = new Error('outer', { cause: new TypeError('inner') })

			sut.captureError(err)

			// The original value goes to the SDK, which walks the cause chain.
			const [value] = analytics.captureException.mock.calls[0]
			expect(value).toBe(err)
			const { $exception_list } =
				buildErrorPropertiesBuilder().buildFromUnknown(value, {
					mechanism: { handled: true },
				})
			expect($exception_list.map((e) => [e.type, e.value])).toEqual([
				['Error', 'outer'],
				['TypeError', 'inner'],
			])
		})

		it(`@spec ${REPORT_SPEC} "Rejection with a plain value"`, () => {
			sut.captureError({ code: 3 }, 'unhandled_rejection')

			const [value] = analytics.captureException.mock.calls[0]
			expect(value).toEqual({ code: 3 })
			const { $exception_list } =
				buildErrorPropertiesBuilder().buildFromUnknown(value, {
					mechanism: { handled: true },
				})
			expect(JSON.stringify($exception_list)).not.toContain('[object Object]')
			expect($exception_list[0].value).toContain('code')
		})

		it(`@spec ${REPORT_SPEC} "Tokens are redacted from the report"`, () => {
			const err = new Error(
				'Authorization: Bearer abc.def; id eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
			)
			sut.captureError(err)

			// What the SDK builds from that value, through the app's before_send.
			const [value] = analytics.captureException.mock.calls[0]
			const properties = buildErrorPropertiesBuilder().buildFromUnknown(value, {
				mechanism: { handled: true },
			})
			const sent = filterAnalyticsEvent(
				{ event: '$exception', properties: { ...properties } },
				window.location.origin,
				'https://auth.example.test',
			)
			const reported = JSON.stringify(sent?.properties.$exception_list)
			expect(reported).toContain('Bearer [REDACTED]')
			expect(reported).toContain('[JWT_REDACTED]')
			expect(reported).not.toContain('abc.def')
		})

		it(`@spec ${REPORT_SPEC} "Reporting fails"`, () => {
			analytics.captureException.mockImplementation(() => {
				throw new Error('sdk')
			})

			expect(() => sut.captureError(new Error('boom'))).not.toThrow()
		})
	})

	it(`@spec ${REPORT_SPEC} "Breadcrumb tracking"`, () => {
		window.history.replaceState(null, '', '/concerts/e-1')
		sut.addBreadcrumb('navigation', 'concerts/:id')
		recordRpcFailureStep('ArtistService/Follow Internal')
		sut.addBreadcrumb('action', 'follow_artist')

		// No route: a path such as /concerts/e-1 holds an id.
		expect(analytics.addExceptionStep.mock.calls).toEqual([
			['concerts/:id', { type: 'navigation' }],
			['ArtistService/Follow Internal', { type: 'rpc' }],
			['follow_artist', { type: 'action' }],
		])
	})
})
