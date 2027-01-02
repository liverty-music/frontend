import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { UserManager } from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { IDocumentLocation } from '../../src/adapter/browser/document-location'
import { IPasskeyRpcClient } from '../../src/adapter/rpc/clients'
import { takePasskeyReturn } from '../../src/adapter/storage/passkey-return-storage'
import {
	IPasskeyClient,
	type Passkey,
	PasskeyRequestError,
} from '../../src/adapter/zitadel/passkey-client'
import { IAppConfig } from '../../src/config/app-config'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { PasskeyRecord } from '../../src/entities/passkey'
import ja from '../../src/locales/ja/translation.json'
import { PasskeysCallbackRoute } from '../../src/routes/passkeys-callback/passkeys-callback-route'
import { PasskeysRoute } from '../../src/routes/passkeys/passkeys-route'
import { IAuthService } from '../../src/services/auth-service'
import {
	FreshSignInService,
	IFreshSignInService,
} from '../../src/services/fresh-sign-in-service'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { mockFreshSignInUserManager } from '../helpers/mock-fresh-sign-in-user-manager'

vi.mock('oidc-client-ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('oidc-client-ts')>()
	return { ...actual, UserManager: vi.fn() }
})

const FAN_SUB = 'zitadel-user-1'

/** The fan's User: every login hint comes from its email. */
const fanUsers = () => ({ current: { email: 'fan@example.com' } })
const nowSec = () => Math.floor(Date.now() / 1000)

/** The signed-in fan of the main session. */
function mainAuth() {
	return {
		isAuthenticated: true,
		ready: Promise.resolve(),
		user: { profile: { sub: FAN_SUB } },
	}
}

const IPHONE: Passkey = { id: 'pk-1', name: 'Apple iPhone, iOS, Mobile Safari' }
const WINDOWS: Passkey = { id: 'pk-2', name: 'Windows, Chrome' }

/**
 * The passkey-management sign-in, end to end on the app's side: the
 * passkeys route, the callback route and the real FreshSignInService over a
 * stand-in oidc-client-ts UserManager (the hosted login itself is not here).
 */
describe('Passkey management requires a recent sign-in', () => {
	let manager: ReturnType<typeof mockFreshSignInUserManager>
	let container: ReturnType<typeof createTestContainer>

	beforeEach(() => {
		vi.mocked(UserManager).mockReset()
		manager = mockFreshSignInUserManager()
		container = createTestContainer(
			Registration.instance(IAuthService, mainAuth()),
			Registration.instance(IUserStore, fanUsers()),
			Registration.instance(IPasskeyClient, {
				list: vi.fn(async () => [IPHONE]),
			}),
			Registration.instance(IDocumentLocation, {
				assign: vi.fn(),
				replace: vi.fn(),
			}),
			Registration.instance(IPasskeyRpcClient, { list: vi.fn(async () => []) }),
		)
		container.register(FreshSignInService)
	})

	const passkeysRoute = () => container.invoke(PasskeysRoute)
	const callbackRoute = () => container.invoke(PasskeysCallbackRoute)

	it('asks the hosted login to sign in again even right after a sign-in', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Recent sign-in"
		// Opening the row always asks for a new sign-in: Zitadel's login V2
		// ignores max_age, so prompt=login is what makes it ask.
		expect(await passkeysRoute().canLoad()).toBe(false)
		expect(manager.signinRedirect).toHaveBeenCalledWith(
			expect.objectContaining({
				max_age: 300,
				prompt: 'login',
				login_hint: 'fan@example.com',
			}),
		)

		// The fan signs in again in the hosted login.
		manager.signInAs(FAN_SUB, nowSec())
		expect(await callbackRoute().canLoad()).toBe('/settings/passkeys')
		expect(await passkeysRoute().canLoad()).toBe(true)
		expect(manager.signinRedirect).toHaveBeenCalledTimes(1)
	})

	it('opens passkey management after the hosted login asked for a passkey again', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Older sign-in"
		// Signed in 3 days ago: the hosted login asks for a sign-in before it
		// returns.
		expect(await passkeysRoute().canLoad()).toBe(false)
		expect(manager.signinRedirect).toHaveBeenCalledWith(
			expect.objectContaining({ max_age: 300, prompt: 'login' }),
		)

		manager.signInAs(FAN_SUB, nowSec())
		expect(await callbackRoute().canLoad()).toBe('/settings/passkeys')
		expect(await passkeysRoute().canLoad()).toBe(true)
	})

	it('asks the hosted login again when the fan reopens it after leaving', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Re-opening after leaving"
		manager.signInAs(FAN_SUB, nowSec())
		await callbackRoute().canLoad()
		const open = passkeysRoute()
		expect(await open.canLoad()).toBe(true)

		// Leaving discards the token.
		open.unloading()
		expect(container.get(IFreshSignInService).sessionFor('passkeys')).toBeNull()

		// Reopening asks the hosted login for a sign-in again.
		expect(await passkeysRoute().canLoad()).toBe(false)
		expect(manager.signinRedirect).toHaveBeenCalledTimes(1)
		expect(manager.signinRedirect).toHaveBeenLastCalledWith(
			expect.objectContaining({ max_age: 300, prompt: 'login' }),
		)
	})

	it('refuses a sign-in that returned another account', async () => {
		manager.signInAs('someone-else', nowSec())
		const callback = callbackRoute()
		expect(await callback.canLoad()).toBe(true)
		expect(callback.failure).toBe('otherAccount')
		expect(container.get(IFreshSignInService).sessionFor('passkeys')).toBeNull()
	})

	it('shows a failure when the hosted login sign-in did not complete', async () => {
		manager.signinCallback.mockRejectedValueOnce(new Error('access_denied'))
		const callback = callbackRoute()
		expect(await callback.canLoad()).toBe(true)
		expect(callback.failure).toBe('failed')
	})

	it('sends a guest back to Settings', async () => {
		const child = container.createChild()
		child.register(
			Registration.instance(IAuthService, {
				...mainAuth(),
				isAuthenticated: false,
			}),
		)
		expect(await child.invoke(PasskeysRoute).canLoad()).toBe('/settings')
		expect(manager.signinRedirect).not.toHaveBeenCalled()
	})
})

const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<div if.bind="open"><au-slot></au-slot></div>',
		bindables: ['open', 'ariaLabel'],
	},
	class {},
)

/** Rendered fixtures, stopped after each test so no listener outlives it. */
const mounted: { stop: (dispose?: boolean) => unknown }[] = []

async function renderManagement(
	passkeys: Passkey[],
	{
		listRecords = async () => [],
		users = fanUsers(),
	}: {
		listRecords?: () => Promise<PasskeyRecord[]>
		/** Stand-in for the UserStore. */
		users?: object
	} = {},
) {
	const records = { list: vi.fn(listRecords) }
	let stored = [...passkeys]
	const client = {
		list: vi.fn(async () => [...stored]),
		remove: vi.fn(async (id: string) => {
			stored = stored.filter((p) => p.id !== id)
		}),
	}
	const location = { assign: vi.fn() }
	const passkeyAuth = {
		sessionFor: () => ({
			userId: FAN_SUB,
			accessToken: 'passkey-token',
			idToken: 'fresh-id-token',
			returnTo: 'passkeys',
		}),
		discard: vi.fn(),
		start: vi.fn(async () => {}),
	}
	const fixture = await createFixture
		.html('<passkeys-route></passkeys-route>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(IAuthService, mainAuth()),
			Registration.instance(IFreshSignInService, passkeyAuth),
			Registration.instance(IUserStore, users),
			Registration.instance(IPasskeyClient, client),
			Registration.instance(IPasskeyRpcClient, records),
			Registration.instance(IDocumentLocation, location),
			Registration.instance(IAppConfig, createMockAppConfig()),
			BottomSheetStub,
			BusyOnClickCustomAttribute,
			PasskeysRoute,
		)
		.build().started
	mounted.push(fixture)
	// Snacks the screen publishes (shown by the shell's <snack-bar>).
	const snacks: Snack[] = []
	fixture.container
		.get(IEventAggregator)
		.subscribe(Snack, (snack: Snack) => snacks.push(snack))
	const host = fixture.appHost
	const vm = CustomElement.for<PasskeysRoute>(
		host.querySelector('passkeys-route') as HTMLElement,
	).viewModel

	async function settle(): Promise<void> {
		await new Promise((r) => setTimeout(r, 0))
		await tasksSettled()
	}
	// The router calls `loading` when the route opens.
	vm.loading()
	await settle()

	const names = () =>
		[...host.querySelectorAll('[data-testid="passkeys-name"]')].map((n) =>
			n.textContent?.trim(),
		)
	const removeButtons = () => [
		...host.querySelectorAll<HTMLButtonElement>(
			'[data-testid="passkeys-remove"]',
		),
	]
	const q = <T extends Element>(testId: string) =>
		host.querySelector<T>(`[data-testid="${testId}"]`)
	const added = () =>
		[...host.querySelectorAll('[data-testid="passkeys-item"]')].map(
			(item) =>
				item.querySelector('time')?.getAttribute('datetime') ?? undefined,
		)

	return {
		snacks,
		added,
		records,
		vm,
		container: fixture.container,
		client,
		passkeyAuth,
		location,
		names,
		removeButtons,
		q,
		settle,
		setStored: (next: Passkey[]) => {
			stored = next
		},
	}
}

describe('Passkey management lists, adds and removes passkeys (fixture)', () => {
	afterEach(async () => {
		for (const f of mounted.splice(0)) await f.stop(true)
		sessionStorage.clear()
	})

	it('lists both passkeys with their names, each offering removal', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Two passkeys"
		const { names, removeButtons } = await renderManagement([IPHONE, WINDOWS])
		expect(names()).toEqual([
			'Apple iPhone, iOS, Mobile Safari',
			'Windows, Chrome',
		])
		expect(removeButtons().map((b) => b.disabled)).toEqual([false, false])
	})

	it('shows a recorded passkey by its provider name with the date it was added', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Recorded passkey"
		const pixel: Passkey = {
			id: 'pk-9',
			name: 'Google Pixel 9, Android, Chrome',
		}
		const { names, added, q } = await renderManagement([pixel], {
			listRecords: async () => [
				{
					id: 'pk-9',
					providerName: 'Google Password Manager',
					// 2026-10-20 10:00 JST
					createTime: new Date('2026-10-20T01:00:00Z'),
				},
			],
		})
		expect(names()).toEqual(['Google Password Manager'])
		expect(added()).toEqual(['2026-10-20'])
		expect(q('passkeys-added')?.textContent).toContain('2026')
	})

	it('shows a passkey without a record by its name and no date', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Passkey without a record"
		const { names, added } = await renderManagement([IPHONE, WINDOWS], {
			listRecords: async () => [
				{
					id: 'pk-1',
					providerName: 'iCloud Keychain',
					createTime: new Date('2026-10-01T00:00:00Z'),
				},
			],
		})
		expect(names()).toEqual(['iCloud Keychain', 'Windows, Chrome'])
		expect(added()).toEqual(['2026-10-01', undefined])
	})

	it('still lists the passkeys by name when the records cannot be read', async () => {
		const { names, added, q } = await renderManagement([IPHONE, WINDOWS], {
			listRecords: async () => {
				throw new ConnectError('down', Code.Unavailable)
			},
		})
		expect(q('passkeys-list-error')).toBeNull()
		expect(names()).toEqual([
			'Apple iPhone, iOS, Mobile Safari',
			'Windows, Chrome',
		])
		expect(added()).toEqual([undefined, undefined])
	})

	it('names a passkey without a name "Passkey"', async () => {
		const { names } = await renderManagement([{ id: 'pk-3', name: '' }, IPHONE])
		expect(names()[0]).toBe(ja.passkeys.unnamed)
	})

	it('reads the User for the add button when the start of the app could not', async () => {
		const users = {
			current: undefined as { email: string } | undefined,
			refresh: vi.fn(async () => {
				users.current = { email: 'fan@example.com' }
				return users.current
			}),
		}
		const screen = await renderManagement([IPHONE], { users })

		screen.q<HTMLButtonElement>('passkeys-add')?.click()
		await screen.settle()

		expect(screen.location.assign).toHaveBeenCalledWith(
			'https://auth.test.local/ui/v2/login/passkey/set?loginName=fan%40example.com&organization=test-org-id',
		)
	})

	it('lists the passkeys, and only adding fails, while the User cannot be read', async () => {
		const users = {
			current: undefined,
			refresh: vi.fn(async () => {
				throw new ConnectError('down', Code.Unavailable)
			}),
		}
		const screen = await renderManagement([IPHONE], { users })

		expect(screen.names()).toEqual(['Apple iPhone, iOS, Mobile Safari'])
		screen.q<HTMLButtonElement>('passkeys-add')?.click()
		await screen.settle()

		expect(screen.location.assign).not.toHaveBeenCalled()
		expect(screen.snacks.map((n) => n.message)).toEqual([
			ja.passkeys.addOutcome.failed,
		])
	})

	it('goes nowhere when the screen was left while the User was being read', async () => {
		let answer: () => void = () => {}
		const users = {
			current: undefined,
			refresh: vi.fn(
				() =>
					new Promise<{ email: string }>((resolve) => {
						answer = () => resolve({ email: 'fan@example.com' })
					}),
			),
		}
		const screen = await renderManagement([IPHONE], { users })
		screen.q<HTMLButtonElement>('passkeys-add')?.click()

		screen.vm.unloading()
		answer()
		await screen.settle()

		expect(screen.location.assign).not.toHaveBeenCalled()
	})

	it('adds a passkey on this device in the hosted login and lists one more on return', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Add a passkey on this device"
		const first = await renderManagement([IPHONE])
		first.q<HTMLButtonElement>('passkeys-add')?.click()
		await first.settle()

		// Off to the hosted login's passkey creation for this fan and org.
		expect(first.location.assign).toHaveBeenCalledWith(
			'https://auth.test.local/ui/v2/login/passkey/set?loginName=fan%40example.com&organization=test-org-id',
		)
		// The root route reads the marker on the way back (design D4).
		expect(takePasskeyReturn()).toBe('/settings/passkeys')

		// Back in passkey management, the new passkey is listed.
		const back = await renderManagement([IPHONE, WINDOWS])
		expect(back.names()).toHaveLength(first.names().length + 1)
	})

	it('says the passkey was added when the list comes back with one more', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Passkey added"
		const first = await renderManagement([IPHONE])
		expect(first.snacks).toEqual([])
		first.q<HTMLButtonElement>('passkeys-add')?.click()
		await first.settle()

		// Back through the app root: the root route takes the marker, passkey
		// management opens again (after its own sign-in) and lists one more.
		expect(takePasskeyReturn()).toBe('/settings/passkeys')
		const back = await renderManagement([IPHONE, WINDOWS])
		expect(back.snacks.map((n) => [n.message, n.severity])).toEqual([
			[ja.passkeys.addOutcome.added, 'info'],
		])

		// Said once: the next opening says nothing.
		const again = await renderManagement([IPHONE, WINDOWS])
		expect(again.snacks).toEqual([])
	})

	it('says no passkey was added when the fan comes back by going back and the list is unchanged', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Passkey not added"
		const page = await renderManagement([IPHONE])
		page.q<HTMLButtonElement>('passkeys-add')?.click()
		await page.settle()

		// The browser refused the creation in the hosted login; the fan goes
		// back and the page is restored from the bfcache (no route hook runs).
		window.dispatchEvent(
			new PageTransitionEvent('pageshow', { persisted: true }),
		)
		await page.settle()

		expect(page.client.list).toHaveBeenCalledTimes(2)
		expect(page.snacks.map((n) => n.message)).toEqual([
			ja.passkeys.addOutcome.notAdded,
		])
		// The root marker is dropped too, so a later visit is not redirected.
		expect(takePasskeyReturn()).toBeNull()

		// A pageshow that is not a bfcache restore does not re-list.
		window.dispatchEvent(
			new PageTransitionEvent('pageshow', { persisted: false }),
		)
		await page.settle()
		expect(page.client.list).toHaveBeenCalledTimes(2)
		expect(page.snacks).toHaveLength(1)
	})

	it('says no passkey was added after a reload with the same list', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Passkey not added"
		const first = await renderManagement([IPHONE, WINDOWS])
		first.q<HTMLButtonElement>('passkeys-add')?.click()
		await first.settle()
		const reloaded = await renderManagement([IPHONE, WINDOWS])
		expect(reloaded.snacks.map((n) => n.message)).toEqual([
			ja.passkeys.addOutcome.notAdded,
		])
	})

	it("says before leaving that the hosted login's back action returns here", async () => {
		const { q } = await renderManagement([IPHONE])
		const ids = (
			q('passkeys-add')?.getAttribute('aria-describedby') ?? ''
		).split(' ')
		const notes = ids.map((id) => document.getElementById(id)?.textContent)
		expect(notes).toContain(ja.passkeys.addNote)
	})

	it('says next to the add action that a passkey the device already holds is not created again', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Device that already holds a passkey"
		const { q } = await renderManagement([IPHONE])
		const add = q('passkeys-add')
		const noteId = add?.getAttribute('aria-describedby') ?? ''
		const notes = noteId
			.split(' ')
			.map((id) => document.getElementById(id)?.textContent)
		expect(notes).toContain(ja.passkeys.addExistingNote)
	})

	it('removes a passkey after a confirmation that mentions the passkey manager', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Remove a passkey"
		const { client, names, removeButtons, q, settle } = await renderManagement([
			IPHONE,
			WINDOWS,
		])
		removeButtons()[1]?.click()
		await settle()

		const confirm = q('passkeys-confirm')
		expect(confirm?.textContent).toContain('Windows, Chrome')
		expect(confirm?.textContent).toContain(ja.passkeys.confirm.managerNote)
		expect(client.remove).not.toHaveBeenCalled()

		q<HTMLButtonElement>('passkeys-confirm-remove')?.click()
		await settle()

		// Removed at the identity provider, so it no longer signs in.
		expect(client.remove).toHaveBeenCalledWith('pk-2')
		expect(names()).toEqual(['Apple iPhone, iOS, Mobile Safari'])
		expect(q('passkeys-confirm')).toBeNull()
	})

	it('puts focus on the page when no passkey is left to remove', async () => {
		const { removeButtons, q, settle } = await renderManagement([
			IPHONE,
			WINDOWS,
		])
		removeButtons()[1]?.click()
		await settle()
		q<HTMLButtonElement>('passkeys-confirm-remove')?.click()
		await settle()

		// One passkey is left, which cannot be removed: the page takes focus,
		// not the document.
		expect(document.activeElement?.tagName).toBe('MAIN')
	})

	it('renders the removal in the danger variant and its cancel outlined', async () => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Destructive action"
		const { removeButtons, q, settle } = await renderManagement([
			IPHONE,
			WINDOWS,
		])
		removeButtons()[1]?.click()
		await settle()

		const remove = q<HTMLButtonElement>('passkeys-confirm-remove')
		expect(remove?.classList.contains('button')).toBe(true)
		expect(remove?.dataset.variant).toBe('danger')
		const cancel = q('passkeys-confirm')?.querySelector<HTMLButtonElement>(
			'button:not([data-testid])',
		)
		expect(cancel?.textContent).toBe(ja.passkeys.confirm.cancel)
		expect(cancel?.dataset.variant).toBe('outlined')
	})

	it('disables removal of the last passkey and explains why', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Last passkey"
		const { removeButtons, q, vm, client } = await renderManagement([IPHONE])
		expect(removeButtons().map((b) => b.disabled)).toEqual([true])
		expect(q('passkeys-last-note')?.textContent).toBe(ja.passkeys.lastPasskey)

		// Not even a programmatic call removes it.
		vm.askRemoval(IPHONE)
		await vm.confirmRemoval()
		expect(client.remove).not.toHaveBeenCalled()
	})

	it('removes a passkey once while its row is still leaving the list', async () => {
		const original = document.startViewTransition
		let applyEdit: (() => void) | null = null
		Object.assign(document, {
			// The browser captures the old frame first: the edit comes later.
			startViewTransition: (change: () => void) => {
				const updated = new Promise<void>((resolve) => {
					applyEdit = () => {
						change()
						resolve()
					}
				})
				return {
					ready: Promise.resolve(),
					finished: updated,
					updateCallbackDone: updated,
				}
			},
		})
		try {
			const { client, removeButtons, q, vm, settle } = await renderManagement([
				IPHONE,
				WINDOWS,
			])
			removeButtons()[1]?.click()
			await settle()

			const first = vm.confirmRemoval()
			await vi.waitFor(() => expect(applyEdit).not.toBeNull())
			// A second tap before the sheet has closed does nothing.
			await vm.confirmRemoval()
			expect(client.remove).toHaveBeenCalledTimes(1)
			expect(q('passkeys-confirm-remove')).not.toBeNull()

			;(applyEdit as unknown as () => void)()
			await first
			expect(client.remove).toHaveBeenCalledTimes(1)
		} finally {
			Object.assign(document, { startViewTransition: original })
			document.documentElement.classList.remove('vt-suppress-root')
		}
	})

	it('says a failed removal failed, offers to try again and keeps the passkey listed', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Removal fails"
		const { client, names, removeButtons, q, settle } = await renderManagement([
			IPHONE,
			WINDOWS,
		])
		client.remove.mockRejectedValueOnce(
			new PasskeyRequestError('failed', 'HTTP 503'),
		)
		removeButtons()[1]?.click()
		await settle()
		q<HTMLButtonElement>('passkeys-confirm-remove')?.click()
		await settle()

		expect(q('failure-note')?.textContent).toContain(ja.passkeys.confirm.failed)
		expect(q('passkeys-confirm-remove')?.textContent?.trim()).toBe(
			ja.failure.retry,
		)
		expect(names()).toEqual([
			'Apple iPhone, iOS, Mobile Safari',
			'Windows, Chrome',
		])

		// Trying again succeeds.
		q<HTMLButtonElement>('passkeys-confirm-remove')?.click()
		await settle()
		expect(client.remove).toHaveBeenCalledTimes(2)
		expect(names()).toEqual(['Apple iPhone, iOS, Mobile Safari'])
	})

	it.each(['failed', 'unauthenticated'] as const)(
		'tells a removal that fails (%s) after the fan left the screen in a snack',
		async (failure) => {
			const screen = await renderManagement([IPHONE, WINDOWS])
			let refuse: (err: Error) => void = () => {}
			screen.client.remove.mockImplementationOnce(
				() =>
					new Promise((_, reject) => {
						refuse = reject
					}),
			)
			screen.removeButtons()[1]?.click()
			await screen.settle()
			screen.q<HTMLButtonElement>('passkeys-confirm-remove')?.click()

			screen.vm.unloading()
			refuse(new PasskeyRequestError(failure, 'HTTP error'))
			await screen.settle()

			expect(screen.snacks.map((s) => s.message)).toEqual([
				ja.passkeys.confirm.failed,
			])
			expect(screen.passkeyAuth.start).not.toHaveBeenCalled()
		},
	)

	it('asks nobody to sign in when the list is refused after the fan left', async () => {
		const screen = await renderManagement([IPHONE])
		screen.client.list.mockRejectedValueOnce(
			new PasskeyRequestError('unauthenticated', 'HTTP 401'),
		)
		const read = screen.vm.load()
		screen.vm.unloading()
		await read
		expect(screen.passkeyAuth.start).not.toHaveBeenCalled()
	})

	it('says the list could not be read and offers to try again', async () => {
		const { client, vm, q, settle, names } = await renderManagement([IPHONE])
		client.list.mockRejectedValueOnce(
			new PasskeyRequestError('failed', 'network'),
		)
		await vm.load()
		await settle()
		expect(q('passkeys-list-error')?.textContent).toContain(
			ja.failure.service.title,
		)
		await vm.load()
		await settle()
		expect(names()).toEqual(['Apple iPhone, iOS, Mobile Safari'])
	})
})
