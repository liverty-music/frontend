/**
 * The start guard: a classic script that each of the four apps' pages loads
 * before its entry script and before any stylesheet, which would hold it back
 * (`scripts/start-guard.lib.ts` builds it into one file; the page's CSP allows
 * same-origin scripts but not inline ones). It needs nothing of the app at run
 * time. It reports an entry script that fails, which the script cannot do
 * itself, and offers the app the sender of the error report (design D2). Only
 * the fan app's page names PostHog, so only the fan app sends.
 */
import { createErrorReporter } from './error-reporter'
import { watchEntryScript } from './watch-entry-script'

const report = createErrorReporter()
window.__sendErrorReport = report
watchEntryScript(report)
