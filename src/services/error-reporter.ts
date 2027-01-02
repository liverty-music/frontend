import { DI, ILogger, resolve } from 'aurelia'

import { IAnalyticsService } from '../lib/analytics/analytics-service'
import { rpcSpanOf, setRpcFailureStepSink } from './rpc-failure-trace'

/** A readable form of any thrown or rejected value. */
function describe(value: unknown): string {
	if (value instanceof Error || value instanceof ErrorEvent) {
		return value.message
	}
	if (typeof value === 'object' && value !== null) {
		try {
			return JSON.stringify(value)
		} catch {
			// Fall through: a cyclic object has no JSON form.
		}
	}
	return String(value)
}

export const IErrorReporter = DI.createInterface<IErrorReporter>(
	'IErrorReporter',
	(x) => x.singleton(ErrorReporter),
)

export interface IErrorReporter extends ErrorReporter {}

/**
 * Tells the team about an error no screen handled, and the steps that led to
 * it (OpenSpec `components/infrastructure/fan/web/global/error-report`). The
 * fan sees nothing of it: what a fan can act on is told where it failed.
 */
export class ErrorReporter {
	private readonly logger = resolve(ILogger).scopeTo('ErrorReporter')
	private readonly analytics = resolve(IAnalyticsService)
	/** Error objects already reported. */
	private readonly reported = new WeakSet<object>()

	public constructor() {
		setRpcFailureStepSink((label) => this.addBreadcrumb('rpc', label))
	}

	/**
	 * Reports `error`, caught at `source`. Never throws. An error object is
	 * reported where it is caught first: the router announces a failed
	 * navigation and then rejects a promise with the same error.
	 */
	public captureError(error: unknown, source = 'unknown'): void {
		if (typeof error === 'object' && error !== null) {
			if (this.reported.has(error)) return
			this.reported.add(error)
		}
		this.logger.error(describe(error), {
			context: source,
			route: window.location.pathname,
		})
		try {
			const cause = (error as { cause?: unknown } | null)?.cause
			const span = rpcSpanOf(error) ?? rpcSpanOf(cause)
			this.analytics.captureException(error, {
				error_source: source,
				// The referral code itself never leaves the device; the report
				// says only whether one was present (OpenSpec `global/analytics`).
				has_ref: new URLSearchParams(window.location.search).has('ref'),
				...(span && { $trace_id: span.traceId, $span_id: span.spanId }),
			})
		} catch (err) {
			this.logger.warn('Error report failed', { error: err })
		}
	}

	/**
	 * Records a step for the next error report: a screen the fan moved to, a
	 * failed request or a key action. `label` is a screen name,
	 * `<Service>/<Method> <Code>` or an action name, never text the fan typed,
	 * an id or a query string. The report holds no path for it either, because
	 * a path can hold an id (`/concerts/<id>`).
	 */
	public addBreadcrumb(
		type: 'navigation' | 'rpc' | 'action',
		label: string,
	): void {
		this.analytics.addExceptionStep(label, { type })
	}
}
