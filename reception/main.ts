import './styles/main.css'
import { RouterConfiguration } from '@aurelia/router'
import Aurelia, {
	ConsoleSink,
	LoggerConfiguration,
	LogLevel,
	Registration,
} from 'aurelia'

import { showStartupError } from '../shared/ui/startup-error/startup-error'
import {
	IReceptionConfig,
	loadReceptionConfig,
	type ReceptionConfig,
} from './config/reception-config'
import { ReceptionShell } from './reception-shell/reception-shell'

function resolveLogLevel(level: ReceptionConfig['logLevel']): LogLevel {
	const map: Record<ReceptionConfig['logLevel'], LogLevel> = {
		trace: LogLevel.trace,
		debug: LogLevel.debug,
		info: LogLevel.info,
		warn: LogLevel.warn,
		error: LogLevel.error,
	}
	return map[level]
}

function removeBootstrapLoadingIndicator(): void {
	document.getElementById('bootstrap-loading')?.remove()
}

function showStaticErrorPage(err: unknown): void {
	showStartupError(err)
	console.error('Reception bootstrap failure:', err)
}

/**
 * Reception app bootstrap: venue staff open a Scanner's link on their phone.
 * It loads its own `/config.json` (environment, reception API base URL, log
 * level) and registers no OIDC client, no sign-in and no service worker, so it
 * cannot read or use console tokens even by mistake. It is served from its own
 * origin (`reception.<domain>`), separate from the console's browser storage.
 * See OpenSpec change `isolate-venue-reception`, design D4.
 */
async function bootstrap(): Promise<void> {
	const config = await loadReceptionConfig()

	const au = new Aurelia()
	au.register(Registration.instance(IReceptionConfig, config))
	au.register(RouterConfiguration)
	au.register(
		LoggerConfiguration.create({
			level: resolveLogLevel(config.logLevel),
			sinks: [ConsoleSink],
		}),
	)

	au.app(ReceptionShell)
	await au.start()

	removeBootstrapLoadingIndicator()
}

bootstrap().catch(showStaticErrorPage)
