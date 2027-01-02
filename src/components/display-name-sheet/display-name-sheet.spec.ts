import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMockAnalytics } from '../../../test/helpers/mock-analytics'
import { IEmailVerificationRpcClient } from '../../adapter/rpc/client/email-verification-client'
import { IUserRpcClient } from '../../adapter/rpc/client/user-client'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { IUserStore, UserStore } from '../../services/user-store'
import { DisplayNameSheet } from './display-name-sheet'

const SPEC = 'components/infrastructure/fan/web/global/display-name-sheet'

/** The sheet draws its content in place; a spec needs no popover. */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'heading'],
	},
	class {},
)

/** A stand-in UserStore that behaves as the real one for a guest or a fan. */
function makeStore(name: string | null, signedIn: boolean) {
	const rpc = { setDisplayName: vi.fn(async (_name: string | null) => {}) }
	const store = {
		currentDisplayName: name,
		async saveDisplayName(next: string | null): Promise<void> {
			if (signedIn) await rpc.setDisplayName(next)
			store.currentDisplayName = next
		},
	}
	return { store, rpc }
}

async function render(
	name: string | null = null,
	signedIn = false,
	/** The store the sheet saves through; a stand-in unless the real one. */
	real = false,
) {
	const { store, rpc } = makeStore(name, signedIn)
	const analytics = createMockAnalytics()
	const fixture = await createFixture
		.html('<display-name-sheet></display-name-sheet>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
					fallbackLng: 'ja',
				}
			}),
			real
				? Registration.singleton(IUserStore, UserStore)
				: Registration.instance(IUserStore, store),
			Registration.instance(IUserRpcClient, rpc),
			Registration.instance(IEmailVerificationRpcClient, {}),
			Registration.instance(IAuthService, { isAuthenticated: signedIn }),
			Registration.instance(IAnalyticsService, analytics),
			BottomSheetStub,
			BusyOnClickCustomAttribute,
			DisplayNameSheet,
		)
		.build().started
	const host = fixture.appHost
	const sut = CustomElement.for<DisplayNameSheet>(
		host.querySelector('display-name-sheet') as HTMLElement,
	).viewModel
	const q = <T extends Element>(testId: string) =>
		host.querySelector<T>(`[data-testid="${testId}"]`)
	const settle = async () => {
		await new Promise((done) => setTimeout(done))
		await tasksSettled()
	}
	const input = () =>
		q<HTMLInputElement>('display-name-input') as HTMLInputElement
	return {
		host,
		sut,
		rpc,
		analytics,
		input,
		error: () => q('display-name-error')?.textContent?.trim(),
		saveError: () => q('failure-note')?.textContent?.trim(),
		async open(surface: 'tier' | 'settings' = 'settings') {
			sut.open(surface)
			await settle()
		},
		async enter(value: string) {
			input().value = value
			input().dispatchEvent(new Event('input'))
			await tasksSettled()
		},
		async save() {
			q<HTMLFormElement>('display-name-sheet')?.dispatchEvent(
				new Event('submit', { cancelable: true }),
			)
			await settle()
		},
		stop: () => fixture.stop(true),
	}
}

describe('the display name sheet', () => {
	beforeEach(() => localStorage.clear())

	it(`@spec ${SPEC} "No display name yet"`, async () => {
		const r = await render()

		await r.open()

		expect(r.input().value).toBe('')
		expect(r.host.textContent).toContain(ja.displayName.note)
		await r.stop()
	})

	it(`@spec ${SPEC} "Changing it"`, async () => {
		const r = await render('りん')

		await r.open()

		expect(r.input().value).toBe('りん')
		await r.stop()
	})

	it(`@spec ${SPEC} "Signed-in fan"`, async () => {
		const r = await render(null, true)
		await r.open()

		await r.enter('りん ')
		await r.save()

		expect(r.rpc.setDisplayName).toHaveBeenCalledExactlyOnceWith('りん')
		expect(r.sut.isOpen).toBe(false)
		await r.stop()
	})

	it(`@spec ${SPEC} "Guest"`, async () => {
		const r = await render(null, false, true)
		await r.open()

		await r.enter('りん')
		await r.save()

		expect(r.rpc.setDisplayName).not.toHaveBeenCalled()
		expect(r.sut.isOpen).toBe(false)
		await r.stop()

		// A reload: a new app over the same device.
		const reloaded = await render(null, false, true)
		await reloaded.open()

		expect(reloaded.input().value).toBe('りん')
		await reloaded.stop()
	})

	it(`@spec ${SPEC} "Removing it"`, async () => {
		const r = await render('りん', true)
		await r.open()

		await r.enter('')
		await r.save()

		expect(r.rpc.setDisplayName).toHaveBeenCalledExactlyOnceWith(null)
		expect(r.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'display_name.changed',
			{ surface: 'settings', is_set: false },
		)
		await r.stop()
	})

	it(`@spec ${SPEC} "Too long"`, async () => {
		const r = await render(null, true)
		await r.open()

		await r.enter('あ'.repeat(21))
		await r.save()

		expect(r.error()).toBe(ja.displayName.problem.tooLong)
		expect(r.input().getAttribute('aria-invalid')).toBe('true')
		expect(r.rpc.setDisplayName).not.toHaveBeenCalled()
		expect(r.sut.isOpen).toBe(true)
		await r.stop()
	})

	it('says at the field that a character cannot be used', async () => {
		const r = await render()
		await r.open()

		await r.enter('り\u202Eん')
		await r.save()

		expect(r.error()).toBe(ja.displayName.problem.invalid)
		expect(r.sut.isOpen).toBe(true)
		await r.stop()
	})

	// @spec components/infrastructure/fan/web/global/error-messages "An action fails in a sheet"
	it(`@spec ${SPEC} "Saving fails"`, async () => {
		const r = await render(null, true)
		r.rpc.setDisplayName.mockRejectedValue(
			new ConnectError('down', Code.Unavailable),
		)
		await r.open()

		await r.enter('りん')
		await r.save()

		expect(r.saveError()).toContain(ja.displayName.saveFailed)
		expect(r.saveError()).toContain(ja.failure.service.reason)
		expect(r.input().value).toBe('りん')
		expect(r.sut.isOpen).toBe(true)
		expect(r.analytics.capture).not.toHaveBeenCalled()
		await r.stop()
	})

	it(`@spec ${SPEC} "Set from the Tier view"`, async () => {
		const r = await render()
		await r.open('tier')

		await r.enter('りん')
		await r.save()

		expect(r.analytics.capture).toHaveBeenCalledExactlyOnceWith(
			'display_name.changed',
			{ surface: 'tier', is_set: true },
		)
		expect(JSON.stringify(r.analytics.capture.mock.calls)).not.toContain('りん')
		await r.stop()
	})

	it(`@spec ${SPEC} "Saved without a change"`, async () => {
		const r = await render('りん', true)
		await r.open()

		await r.save()

		expect(r.rpc.setDisplayName).not.toHaveBeenCalled()
		expect(r.analytics.capture).not.toHaveBeenCalled()
		expect(r.sut.isOpen).toBe(false)
		await r.stop()
	})
})
