import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import {
	IAuthService,
	SessionRejectedError,
} from '../../shared/services/auth-service'
import { PageError } from '../../src/components/page-error/page-error'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import ja from '../../src/locales/ja/translation.json'
import { createMockAuth } from '../helpers/mock-auth'

async function render(auth = createMockAuth(), asFan = true) {
	const read = vi.fn()
	const fixture = await createFixture
		.html(
			'<page-error cause.bind="cause" retry-action.bind="() => read()" as-fan.bind="asFan"></page-error>',
		)
		.component(
			class {
				public readonly cause = 'offline'
				public readonly read = read
				public readonly asFan = asFan
			},
		)
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
				}
			}),
			Registration.instance(IAuthService, auth),
			PageError,
			BusyOnClickCustomAttribute,
		)
		.build().started
	await tasksSettled()
	return { auth, fixture, read }
}

describe('page error, after the access token expired', () => {
	// @spec components/infrastructure/fan/web/global/ui-primitives "The connection returns after a long time"
	it('renews the session before it reads again', async () => {
		const { auth, fixture, read } = await render()
		auth.renewSession.mockImplementation(async () => {
			auth.isAuthenticated = true
			return null
		})
		read.mockImplementation(() => auth.isAuthenticated)

		window.dispatchEvent(new Event('online'))

		await vi.waitFor(() => expect(read).toHaveReturnedWith(true))
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/ui-primitives "The connection returns after a long time"
	it('reads nothing as a guest while the session cannot be renewed', async () => {
		const { auth, fixture, read } = await render()
		auth.renewSession.mockRejectedValue(new TypeError('Failed to fetch'))

		fixture.appHost.querySelector('button')?.click()

		await vi.waitFor(() =>
			expect(
				fixture.appHost.querySelector('[role="status"]')?.textContent,
			).toMatch(/^\d\d:\d\d に試しました/),
		)
		expect(read).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/error-messages "A retry after the sign-in expired"
	it('opens Welcome when the session is over, and reads nothing as a guest', async () => {
		const { auth, fixture, read } = await render()
		const assign = vi.fn()
		vi.stubGlobal('location', { ...window.location, assign })
		auth.renewSession.mockRejectedValue(new SessionRejectedError())

		fixture.appHost.querySelector('button')?.click()

		await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/welcome'))
		expect(auth.prepareForcedReauth).toHaveBeenCalledOnce()
		expect(read).not.toHaveBeenCalled()
		vi.unstubAllGlobals()
		await fixture.stop(true)
	})

	it('reads again without a renewal while the session is usable', async () => {
		const { auth, fixture, read } = await render(
			createMockAuth({ isAuthenticated: true }),
		)

		fixture.appHost.querySelector('button')?.click()

		expect(read).toHaveBeenCalledOnce()
		expect(auth.renewSession).not.toHaveBeenCalled()
		await fixture.stop(true)
	})

	it('reloads the app without asking for a session', async () => {
		const { auth, fixture, read } = await render(createMockAuth(), false)

		fixture.appHost.querySelector('button')?.click()

		expect(read).toHaveBeenCalledOnce()
		expect(auth.renewSession).not.toHaveBeenCalled()
		await fixture.stop(true)
	})
})
