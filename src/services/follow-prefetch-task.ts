import { AppTask, IContainer, ILogger } from 'aurelia'

import { IAuthService } from './auth-service'
import { IFollowStore } from './follow-store'

/**
 * Load the fan's follow list as soon as the session is known, without blocking
 * start-up: a guest's from the device, a signed-in fan's from the server. This
 * is where a guest's kept follows come back after a page load, on every screen
 * and at any onboarding state. For a signed-in fan it saves Discovery, which
 * picks its seeds from the list, a round trip before the first similar-artist
 * request. Exported apart from the `AppTask` so tests can run it.
 */
export function runFollowPrefetch(container: IContainer): void {
	const auth = container.get(IAuthService)
	const logger = container.get(ILogger).scopeTo('FollowPrefetchTask')
	void auth.ready.then(() => {
		container
			.get(IFollowStore)
			.ensureLoaded()
			.catch((err: unknown) => {
				// Discovery retries through ensureLoaded; nothing to surface here.
				logger.warn('Follow prefetch failed', { error: err })
			})
	})
}

export const FollowPrefetchTask = AppTask.activating(
	IContainer,
	runFollowPrefetch,
)
