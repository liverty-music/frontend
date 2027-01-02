import { vi } from 'vitest'

import type { IErrorReporter } from '../../src/services/error-reporter'

/** A mock of IErrorReporter that reports nothing. */
export function createMockErrorReporter(): Partial<IErrorReporter> {
	return { captureError: vi.fn(), addBreadcrumb: vi.fn() }
}
