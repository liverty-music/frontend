import { I18N, I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, IEventAggregator, Registration } from 'aurelia'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import {
	type EmailVerificationResume,
	loadEmailVerificationResume,
} from '../../src/adapter/storage/email-verification-storage'
import {
	EmailVerificationSheet,
	VERIFIED_SHOW_MS,
} from '../../src/components/email-verification-sheet/email-verification-sheet'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import type { EmailVerification } from '../../src/entities/email-verification'
import type { User } from '../../src/entities/user'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { IAuthService } from '../../src/services/auth-service'
import { IFreshSignInService } from '../../src/services/fresh-sign-in-service'
import { IUserStore } from '../../src/services/user-store'

const SPEC = 'components/infrastructure/fan/web/global/email-verification-sheet'

const OLD = 'fan@example.com'
const NEW = 'new@example.com'

const nowSec = () => Math.floor(Date.now() / 1000)

/** An EmailVerification created this many seconds ago. */
const verification = (email = OLD, ageSec = 0): EmailVerification => ({
	email,
	createTime: new Date(Date.now() - ageSec * 1000),
})

const refusal = (code: Code) => new ConnectError('refused', code)

const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<h2>${heading}</h2><au-slot></au-slot>',
		bindables: ['open', 'heading'],
	},
	class {},
)
const SvgIconStub = CustomElement.define(
	{ name: 'svg-icon', template: '', bindables: ['name', 'size'] },
	class {},
)
const StatePlaceholderStub = CustomElement.define(
	{
		name: 'state-placeholder',
		template: '',
		bindables: ['loading', 'variant', 'rows', 'label'],
	},
	class {},
)

interface Setup {
	/** The fan's User when the sheet opens. */
	user?: Partial<User>
	/** The EmailVerification in progress. */
	pending?: EmailVerification
	/** Seconds since the fan's last sign-in. */
	signedInAgoSec?: number
	/** The ID token of a sign-in asked for by the sheet, once back. */
	freshIdToken?: string
	/** Seconds since that sign-in. */
	freshAgoSec?: number
	/** Let the mark move, for a test that drives its frames. */
	motion?: boolean
}

const mounted: { stop: (dispose?: boolean) => unknown }[] = []

async function setup({
	user = {},
	pending,
	signedInAgoSec = 3 * 24 * 60 * 60,
	freshIdToken,
	freshAgoSec = 0,
	motion = false,
}: Setup = {}) {
	let current = {
		id: 'user-1',
		email: OLD,
		emailVerified: false,
		...user,
	} as User
	let asked = pending
	const users = {
		get current() {
			return current
		},
		refresh: vi.fn(async (): Promise<User | undefined> => current),
		confirmEmail: vi.fn(async (_code: string): Promise<User> => {
			current = {
				...current,
				email: asked?.email ?? current.email,
				emailVerified: true,
			}
			return current
		}),
	}
	const rpc = {
		get: vi.fn(async () => asked),
		create: vi.fn(async (change?: { email: string }) => {
			asked = verification(change?.email ?? asked?.email ?? current.email)
			return asked
		}),
	}
	const auth = {
		ready: Promise.resolve(),
		isAuthenticated: true,
		user: {
			id_token: 'session-id-token',
			profile: { sub: 'zitadel-1', auth_time: nowSec() - signedInAgoSec },
		},
	}
	let held = freshIdToken
		? { idToken: freshIdToken, receivedAt: Date.now() - freshAgoSec * 1000 }
		: null
	const freshSignIn = {
		sessionFor: vi.fn(() => held),
		start: vi.fn(async () => {}),
		discard: vi.fn(() => {
			held = null
		}),
	}
	const analytics = { capture: vi.fn() }

	const fixture = await createFixture
		.html('<email-verification-sheet></email-verification-sheet>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'ja',
					resources: { ja: { translation: ja }, en: { translation: en } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(IUserStore, users),
			Registration.instance(IEmailVerificationRpcClient, rpc),
			Registration.instance(IAuthService, auth),
			Registration.instance(IFreshSignInService, freshSignIn),
			Registration.instance(IAnalyticsService, analytics),
			// jsdom has no matchMedia; still, the mark draws without frames.
			Registration.instance(IAnimationPreference, { reducedMotion: !motion }),
			BottomSheetStub,
			SvgIconStub,
			StatePlaceholderStub,
			BusyOnClickCustomAttribute,
			EmailVerificationSheet,
		)
		.build().started
	mounted.push(fixture)

	const host = fixture.appHost
	const vm = CustomElement.for<EmailVerificationSheet>(
		host.querySelector('email-verification-sheet') as HTMLElement,
	).viewModel
	const publish = vi.spyOn(
		fixture.container.get(IEventAggregator) as {
			publish(...args: unknown[]): void
		},
		'publish',
	)

	const q = <T extends Element = HTMLElement>(testId: string) =>
		host.querySelector<T>(`[data-testid="email-verification-${testId}"]`)

	async function settle(): Promise<void> {
		for (let i = 0; i < 3; i++) {
			await new Promise((r) => setTimeout(r, 0))
			await tasksSettled()
		}
	}

	/** Open the sheet, as the email row does, or as Settings does on return. */
	async function open(resume?: EmailVerificationResume): Promise<void> {
		void vm.show(resume)
		await settle()
	}

	/** Put a value in the code field as typing or pasting does. */
	async function enter(value: string): Promise<void> {
		const input = q<HTMLInputElement>('code') as HTMLInputElement
		input.value = value
		input.dispatchEvent(new Event('input'))
		await settle()
	}

	/** `enter` without waiting, for a test that runs the timers itself. */
	async function type(value: string): Promise<void> {
		const input = q<HTMLInputElement>('code') as HTMLInputElement
		input.value = value
		input.dispatchEvent(new Event('input'))
	}

	/** Type an address into the address step and send it. */
	async function sendTo(address: string): Promise<void> {
		const input = q<HTMLInputElement>('address') as HTMLInputElement
		input.value = address
		input.dispatchEvent(new Event('input'))
		await tasksSettled()
		q<HTMLFormElement>('address-form')?.dispatchEvent(
			new Event('submit', { cancelable: true }),
		)
		await settle()
	}

	async function tap(testId: string): Promise<void> {
		q<HTMLButtonElement>(testId)?.click()
		await settle()
	}

	/** The text of an element of the sheet, or null when it is not shown. */
	const text = (testId: string) => q(testId)?.textContent?.trim() ?? null
	const view = () => q('sheet')?.getAttribute('data-view')
	const published = () =>
		publish.mock.calls.map(([event]) => (event as { message?: string }).message)
	const heading = () => host.querySelector('h2')?.textContent
	const i18n = fixture.container.get(I18N)

	return {
		host,
		vm,
		users,
		rpc,
		freshSignIn,
		auth,
		analytics,
		q,
		open,
		enter,
		type,
		sendTo,
		tap,
		text,
		view,
		settle,
		published,
		heading,
		i18n,
	}
}

afterEach(async () => {
	vi.useRealTimers()
	for (const fixture of mounted.splice(0)) await fixture.stop(true)
	sessionStorage.clear()
})

describe('email-verification-sheet: the step the fan is at', () => {
	/** The sheet says what could not be done and why, and offers to try again. */
	const expectLoadFailed = (
		sheet: Awaited<ReturnType<typeof setup>>,
		what: string,
	) => {
		const alert = sheet.q('sheet')?.querySelector('[role="alert"]')
		expect(alert?.textContent).toContain(what)
		expect(alert?.textContent).toContain(ja.failure.service.reason)
		// @spec components/infrastructure/fan/web/global/ui-primitives "Any screen that cannot be read"
		expect(sheet.text('reload')).toBe(ja.failure.retry)
	}

	it(`@spec ${SPEC} "Unverified email"`, async () => {
		const sheet = await setup()

		await sheet.open()

		expect(sheet.rpc.create).toHaveBeenCalledExactlyOnceWith()
		expect(sheet.view()).toBe('code')
		expect(sheet.text('sent-to')).toContain(OLD)
		expect(sheet.text('sent-to')).toContain('6桁')
		expect(sheet.text('sent-to')).toContain('1時間')
		const field = sheet.q<HTMLInputElement>('code')
		expect(field?.getAttribute('inputmode')).toBe('numeric')
		expect(field?.getAttribute('autocomplete')).toBe('one-time-code')
	})

	it(`@spec ${SPEC} "Back from the mail app after a reload"`, async () => {
		const sheet = await setup({ pending: verification(OLD, 5 * 60) })

		await sheet.open()

		expect(sheet.view()).toBe('code')
		expect(sheet.text('sent-to')).toContain(OLD)
		expect(sheet.rpc.create).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Verified email"`, async () => {
		const sheet = await setup({ user: { emailVerified: true } })

		await sheet.open()

		expect(sheet.view()).toBe('address')
		expect(sheet.rpc.create).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Step cannot be read"`, async () => {
		const sheet = await setup()
		sheet.rpc.get.mockRejectedValueOnce(refusal(Code.Unavailable))

		await sheet.open()
		expectLoadFailed(sheet, ja.emailVerification.loadFailed)

		await sheet.tap('reload')
		expect(sheet.view()).toBe('code')
	})

	it(`@spec ${SPEC} "First code cannot be sent"`, async () => {
		const sheet = await setup()
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.Unavailable))

		await sheet.open()
		expect(sheet.rpc.create).toHaveBeenCalledOnce()
		expectLoadFailed(sheet, ja.emailVerification.loadFailed)

		await sheet.tap('reload')
		expect(sheet.view()).toBe('code')
	})
})

describe('email-verification-sheet: the code', () => {
	// @spec components/infrastructure/fan/web/global/email-verification-sheet "Verified"
	it(`@spec ${SPEC} "Pasted code"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()

		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

		void sheet.type('123456')
		await vi.advanceTimersByTimeAsync(100)

		expect(sheet.users.confirmEmail).toHaveBeenCalledExactlyOnceWith('123456')
		expect(sheet.view()).toBe('verified')
		expect(sheet.text('verified')).toContain('メールアドレスを確認しました')
		expect(sheet.text('verified')).toContain(OLD)
		expect(sheet.host.querySelector('.verification-mark-check')).not.toBeNull()
		expect(sheet.q('verified')?.closest('output')).not.toBeNull()
		expect(sheet.vm.open).toBe(true)
		// The sheet says it, so no snack repeats it.
		expect(sheet.published()).not.toContain('メールアドレスを確認しました')

		await vi.advanceTimersByTimeAsync(VERIFIED_SHOW_MS)

		expect(sheet.vm.open).toBe(false)
	})

	it('stops drawing the mark when the sheet is closed while the code is checked', async () => {
		const frames = new Set<number>()
		let asked = 0
		const request = vi
			.spyOn(globalThis, 'requestAnimationFrame')
			.mockImplementation(() => {
				frames.add(++asked)
				return asked
			})
		const cancel = vi
			.spyOn(globalThis, 'cancelAnimationFrame')
			.mockImplementation((frame) => {
				frames.delete(frame)
			})
		const sheet = await setup({ pending: verification(), motion: true })
		await sheet.open()
		sheet.users.confirmEmail.mockImplementationOnce(
			() => new Promise<User>(() => {}),
		)
		await sheet.enter('123456')
		expect(frames.size).toBe(1)

		sheet.vm.close()
		await sheet.settle()

		expect(frames.size).toBe(0)
		request.mockRestore()
		cancel.mockRestore()
	})

	it('records no dismissal when the verified sheet is closed early', async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		await sheet.enter('123456')

		sheet.vm.close()

		expect(sheet.vm.open).toBe(false)
		expect(sheet.analytics.capture).not.toHaveBeenCalledWith(
			'email_verification.dismissed',
			expect.anything(),
		)
	})

	it(`@spec ${SPEC} "Closed while the code is checked"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		let answer = (_user: User) => {}
		sheet.users.confirmEmail.mockImplementationOnce(
			() =>
				new Promise<User>((resolve) => {
					answer = resolve
				}),
		)
		await sheet.enter('123456')
		sheet.vm.close()

		answer({ ...sheet.users.current, emailVerified: true })
		await sheet.settle()

		expect(sheet.vm.open).toBe(false)
		expect(sheet.published()).toContain('メールアドレスを確認しました')
	})

	it('keeps a sheet opened again from being closed by the earlier success', async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		void sheet.type('123456')
		await vi.advanceTimersByTimeAsync(100)

		void sheet.vm.show()
		await vi.advanceTimersByTimeAsync(VERIFIED_SHOW_MS)

		expect(sheet.vm.open).toBe(true)
	})

	it(`@spec ${SPEC} "Pasted with spaces"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()

		await sheet.enter(' 123 456 ')

		expect(sheet.users.confirmEmail).toHaveBeenCalledExactlyOnceWith('123456')
	})

	it(`@spec ${SPEC} "Code being checked"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		await sheet.enter('12345')
		expect(sheet.users.confirmEmail).not.toHaveBeenCalled()

		sheet.users.confirmEmail.mockImplementationOnce(
			() => new Promise<User>(() => {}),
		)
		const field = sheet.q<HTMLInputElement>('code') as HTMLInputElement
		field.focus()
		await sheet.enter('123456')

		expect(document.activeElement).toBe(field)
		// The property: jsdom does not implement `inert`, so no attribute or lost
		// focus would show it.
		expect(
			field.closest<HTMLElement>('.email-verification-code-step')?.inert,
		).toBeFalsy()
		expect(field.readOnly).toBe(true)
		expect(sheet.host.querySelector('verification-mark')).not.toBeNull()
		expect(sheet.host.textContent).toContain('確認しています')
		await sheet.enter('999999')
		expect(sheet.users.confirmEmail).toHaveBeenCalledOnce()
	})

	it('takes no tap on the hidden buttons while it checks a code', async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.users.confirmEmail.mockImplementationOnce(
			() => new Promise<User>(() => {}),
		)
		// The property: jsdom does not implement `inert`.
		const inert = (testId: string) =>
			sheet.q(testId)?.closest<HTMLElement>('.sheet-actions')?.inert
		expect(inert('resend')).toBeFalsy()

		await sheet.enter('123456')

		expect(inert('resend')).toBe(true)
		expect(inert('other-address')).toBe(true)
	})

	it('keeps the focus in the code field when the code is confirmed again', async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		sheet.users.confirmEmail
			.mockRejectedValueOnce(refusal(Code.Unavailable))
			.mockImplementationOnce(() => new Promise<User>(() => {}))
		await sheet.enter('123456')
		const again = sheet.q<HTMLButtonElement>('confirm-again')
		// As a tap or the keyboard leaves it: on the button.
		again?.focus()

		await sheet.tap('confirm-again')

		expect(sheet.q('confirm-again')).toBeNull()
		expect(document.activeElement).toBe(sheet.q('code'))
	})

	it(`@spec ${SPEC} "Address step opened"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		// As a tap or the keyboard leaves it: on the button.
		sheet.q<HTMLButtonElement>('other-address')?.focus()

		await sheet.tap('other-address')

		expect(document.activeElement).toBe(sheet.q('address'))
	})

	it(`@spec ${SPEC} "Code sent to another address"`, async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			signedInAgoSec: 60,
		})
		await sheet.open()

		await sheet.sendTo(NEW)

		expect(document.activeElement).toBe(sheet.q('code'))
	})

	it(`@spec ${SPEC} "Code sent again"`, async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.q<HTMLButtonElement>('resend')?.focus()

		await sheet.tap('resend')

		expect(document.activeElement).toBe(sheet.q('code'))
	})

	it(`@spec ${SPEC} "Step read again"`, async () => {
		const sheet = await setup({ pending: verification() })
		sheet.rpc.get.mockRejectedValueOnce(refusal(Code.Unavailable))
		await sheet.open()

		await sheet.tap('reload')

		expect(document.activeElement).toBe(sheet.q('code'))
	})

	it('moves no focus when a retry answers after the sheet was opened again', async () => {
		const sheet = await setup({ pending: verification() })
		sheet.rpc.get.mockRejectedValueOnce(refusal(Code.Unavailable))
		await sheet.open()
		let answer: () => void = () => {}
		sheet.rpc.get.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = () => resolve(verification())
				}),
		)
		await sheet.tap('reload')
		sheet.vm.close()
		await sheet.open()

		answer()
		await sheet.settle()

		expect(document.activeElement).not.toBe(sheet.q('code'))
	})

	it(`@spec ${SPEC} "Sheet opened"`, async () => {
		const sheet = await setup({ pending: verification() })

		await sheet.open()

		expect(sheet.view()).toBe('code')
		expect(document.activeElement).not.toBe(sheet.q('code'))
	})

	it(`@spec ${SPEC} "Wrong code"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		sheet.users.confirmEmail.mockRejectedValueOnce(
			refusal(Code.InvalidArgument),
		)

		await sheet.enter('123456')

		const field = sheet.q<HTMLInputElement>('code')
		expect(field?.value).toBe('')
		expect(document.activeElement).toBe(field)
		expect(field?.getAttribute('aria-invalid')).toBe('true')
		const error = sheet.q('code-error')
		// @spec components/infrastructure/fan/web/global/error-messages "A refusal the operation knows"
		expect(error?.getAttribute('data-problem')).toBe('wrong')
		expect(error?.localName).not.toBe('failure-note')
		expect(error?.getAttribute('role')).toBe('alert')
		expect(field?.getAttribute('aria-describedby')).toContain(error?.id)
	})

	it.each([
		[Code.FailedPrecondition, 'dead'],
		[Code.ResourceExhausted, 'tooMany'],
	])(`@spec ${SPEC} "Code no longer works" (%s)`, async (code, problem) => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.users.confirmEmail.mockRejectedValueOnce(refusal(code))

		await sheet.enter('123456')

		expect(sheet.q('code-error')?.getAttribute('data-problem')).toBe(problem)
		expect(sheet.q<HTMLInputElement>('code')?.disabled).toBe(true)
		expect(sheet.q<HTMLButtonElement>('resend')?.disabled).toBe(false)

		// The way on: a new code takes a code again.
		await sheet.tap('resend')
		expect(sheet.q('code-error')).toBeNull()
		expect(sheet.q<HTMLInputElement>('code')?.disabled).toBe(false)
	})

	it(`@spec ${SPEC} "Address taken"`, async () => {
		const sheet = await setup({ pending: verification(NEW) })
		await sheet.open()
		sheet.users.confirmEmail.mockRejectedValueOnce(refusal(Code.AlreadyExists))

		await sheet.enter('123456')

		expect(sheet.q('code-error')?.getAttribute('data-problem')).toBe('taken')
		expect(sheet.text('code-error')).toBe(ja.emailVerification.code.taken)
		await sheet.tap('other-address')
		expect(sheet.view()).toBe('address')
	})

	it(`@spec ${SPEC} "Network failure"`, async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		sheet.users.confirmEmail.mockRejectedValueOnce(refusal(Code.Unavailable))

		await sheet.enter('123456')

		expect(sheet.q<HTMLInputElement>('code')?.value).toBe('123456')
		expect(sheet.q('code-error')?.getAttribute('data-problem')).toBe('failed')

		await sheet.tap('confirm-again')
		expect(sheet.users.confirmEmail).toHaveBeenLastCalledWith('123456')
		expect(sheet.view()).toBe('verified')
	})
})

describe('email-verification-sheet: a new code', () => {
	it('counts down from the time the code was created', async () => {
		const sheet = await setup({ pending: verification(OLD, 20) })

		await sheet.open()

		expect(sheet.q<HTMLButtonElement>('resend')?.disabled).toBe(true)
		expect(sheet.text('resend')).toBe('コードを再送 (40秒)')
	})

	// The server's create time and the device's clock may be minutes apart.
	it.each([
		['behind', 10 * 60],
		['ahead', -10 * 60],
	])(
		'waits 60 seconds after a send on a device whose clock is %s',
		async (_, serverAheadSec) => {
			const sheet = await setup({ pending: verification(OLD, 61) })
			await sheet.open()
			sheet.rpc.create.mockResolvedValueOnce(verification(OLD, -serverAheadSec))
			const resend = () => sheet.q<HTMLButtonElement>('resend')
			vi.useFakeTimers()
			try {
				resend()?.click()
				await vi.advanceTimersByTimeAsync(0)
				await tasksSettled()
				expect(sheet.text('resend')).toBe('コードを再送 (60秒)')

				await vi.advanceTimersByTimeAsync(60_000)
				await tasksSettled()

				expect(resend()?.disabled).toBe(false)
			} finally {
				vi.useRealTimers()
			}
		},
	)

	it('offers another code when a later opening could not send one', async () => {
		const sheet = await setup({ pending: verification() })
		await sheet.open()
		sheet.vm.close()
		sheet.rpc.get.mockResolvedValueOnce(undefined)
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.ResourceExhausted))

		await sheet.open()

		expect(sheet.q<HTMLButtonElement>('resend')?.disabled).toBe(false)
	})

	it(`@spec ${SPEC} "Sent again"`, async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		await sheet.enter('123')

		await sheet.tap('resend')

		expect(sheet.rpc.create).toHaveBeenCalledExactlyOnceWith()
		expect(sheet.text('resend')).toBe('コードを再送 (60秒)')
		expect(sheet.q<HTMLButtonElement>('resend')?.disabled).toBe(true)
		expect(sheet.q<HTMLInputElement>('code')?.value).toBe('')
		expect(sheet.text('resent')).toBe(ja.emailVerification.resent)
	})

	it(`@spec ${SPEC} "New address, 6 minutes later"`, async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			pending: verification(NEW, 6 * 60),
		})
		await sheet.open()

		await sheet.tap('resend')

		// No address is given: the server sends to the pending one, and no
		// sign-in is asked for.
		expect(sheet.rpc.create).toHaveBeenCalledExactlyOnceWith()
		expect(sheet.text('sent-to')).toContain(NEW)
		expect(sheet.freshSignIn.start).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Too many requests"`, async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.ResourceExhausted))

		await sheet.tap('resend')

		expect(sheet.text('send-error')).toContain('しばらくしてから')
		expect(sheet.q<HTMLInputElement>('code')?.disabled).toBe(false)
		await sheet.enter('123456')
		expect(sheet.users.confirmEmail).toHaveBeenCalledWith('123456')
	})

	it(`@spec ${SPEC} "Verified on another device"`, async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.FailedPrecondition))
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

		sheet.q<HTMLButtonElement>('resend')?.click()
		await vi.advanceTimersByTimeAsync(100)

		expect(sheet.view()).toBe('verified')
		expect(sheet.text('verified')).toContain('メールアドレスを確認しました')
		expect(sheet.text('verified')).toContain(OLD)
		await vi.advanceTimersByTimeAsync(VERIFIED_SHOW_MS)
		expect(sheet.vm.open).toBe(false)
		// Read again, so the screen behind shows the address as verified.
		expect(sheet.users.refresh).toHaveBeenCalledTimes(2)
	})

	// The User was verified on another device after the sheet read it.
	it(`@spec ${SPEC} "Verified on another device before the first code"`, async () => {
		const sheet = await setup()
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.FailedPrecondition))
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

		void sheet.vm.show()
		await vi.advanceTimersByTimeAsync(100)

		expect(sheet.view()).toBe('verified')
		expect(sheet.text('verified')).toContain('メールアドレスを確認しました')
		expect(sheet.text('verified')).toContain(OLD)
		await vi.advanceTimersByTimeAsync(VERIFIED_SHOW_MS)
		expect(sheet.vm.open).toBe(false)
		// Read again, so the screen behind shows the address as verified.
		expect(sheet.users.refresh).toHaveBeenCalledTimes(2)
	})

	it("names the User's email when another device changed the address", async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.FailedPrecondition))
		sheet.users.refresh.mockResolvedValueOnce({
			...sheet.users.current,
			email: NEW,
			emailVerified: true,
		})

		await sheet.tap('resend')

		expect(sheet.text('verified')).toContain(NEW)
		expect(sheet.text('verified')).not.toContain(OLD)
	})

	it('leaves a new code usable when the check of the old one fails after it', async () => {
		const sheet = await setup({ pending: verification(OLD, 61) })
		await sheet.open()
		let fail: (reason: ConnectError) => void = () => {}
		sheet.users.confirmEmail.mockImplementationOnce(
			() =>
				new Promise<User>((_resolve, reject) => {
					fail = reject
				}),
		)
		// The buttons take no tap while a code is checked, so the new code is
		// asked for first, and answers while the old one is being checked.
		let send: (sent: EmailVerification) => void = () => {}
		sheet.rpc.create.mockImplementationOnce(
			() =>
				new Promise<EmailVerification>((resolve) => {
					send = resolve
				}),
		)
		await sheet.tap('resend')
		await sheet.enter('123456')
		expect(sheet.users.confirmEmail).toHaveBeenCalledOnce()
		send(verification())
		await sheet.settle()

		fail(refusal(Code.FailedPrecondition))
		await sheet.settle()

		expect(sheet.q('code-error')).toBeNull()
		expect(sheet.q<HTMLInputElement>('code')?.disabled).toBe(false)
	})

	it('suggests the spam folder', async () => {
		const sheet = await setup()
		await sheet.open()

		expect(sheet.q('sheet')?.textContent).toContain(ja.emailVerification.spam)
	})
})

describe('email-verification-sheet: another address', () => {
	it(`@spec ${SPEC} "Another address instead"`, async () => {
		const sheet = await setup({ signedInAgoSec: 60 })
		await sheet.open()
		await sheet.tap('other-address')
		expect(sheet.q('address-form')?.textContent).toContain(OLD)

		await sheet.sendTo(NEW)

		expect(sheet.rpc.create).toHaveBeenLastCalledWith({
			email: NEW,
			idToken: 'session-id-token',
		})
		expect(sheet.view()).toBe('code')
		expect(sheet.text('sent-to')).toContain(NEW)
	})

	it(`@spec ${SPEC} "Malformed address"`, async () => {
		const sheet = await setup({ user: { emailVerified: true } })
		await sheet.open()

		await sheet.sendTo('not-an-address')

		expect(sheet.q('address')?.getAttribute('aria-invalid')).toBe('true')
		expect(sheet.text('address-error')).toBe(
			ja.emailVerification.addressInvalid,
		)
		expect(sheet.rpc.create).not.toHaveBeenCalled()
		expect(sheet.freshSignIn.start).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Just signed in"`, async () => {
		const sheet = await setup({ signedInAgoSec: 2 * 60 })
		await sheet.open()
		await sheet.tap('other-address')

		await sheet.sendTo(NEW)

		expect(sheet.freshSignIn.start).not.toHaveBeenCalled()
		expect(sheet.view()).toBe('code')
	})

	it(`@spec ${SPEC} "Sign-in time not known"`, async () => {
		const sheet = await setup({ user: { emailVerified: true } })
		Reflect.deleteProperty(sheet.auth.user.profile, 'auth_time')
		await sheet.open()

		await sheet.sendTo(NEW)

		expect(sheet.freshSignIn.start).toHaveBeenCalledOnce()
		expect(sheet.rpc.create).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Signed in days ago"`, async () => {
		const before = await setup({ user: { emailVerified: true } })
		await before.open()

		await before.sendTo(NEW)

		expect(before.rpc.create).not.toHaveBeenCalled()
		expect(before.freshSignIn.start).toHaveBeenCalledExactlyOnceWith(
			'emailVerification',
			{ loginHint: OLD, uiLocales: 'ja' },
		)

		// Back from the hosted login, Settings opens the sheet again with what
		// was stored.
		const resume = loadEmailVerificationResume()
		expect(resume).toEqual({ email: NEW })
		const after = await setup({
			user: { emailVerified: true },
			freshIdToken: 'fresh-id-token',
		})
		await after.open(resume ?? undefined)

		expect(after.view()).toBe('address')
		expect(after.q<HTMLInputElement>('address')?.value).toBe(NEW)
		expect(after.rpc.create).not.toHaveBeenCalled()

		// One tap sends it with the new sign-in.
		after
			.q<HTMLFormElement>('address-form')
			?.dispatchEvent(new Event('submit', { cancelable: true }))
		await after.settle()
		expect(after.rpc.create).toHaveBeenCalledExactlyOnceWith({
			email: NEW,
			idToken: 'fresh-id-token',
		})
		expect(after.view()).toBe('code')
		// The proof of the sign-in does not outlive the sheet.
		after.vm.close()
		expect(after.freshSignIn.discard).toHaveBeenCalled()
	})

	it('says nothing was sent when the fan is back without having signed in', async () => {
		const sheet = await setup({ user: { emailVerified: true } })

		await sheet.open({ email: NEW })

		expect(sheet.q('send-error')?.dataset.problem).toBe('signInFailed')
		expect(sheet.q<HTMLInputElement>('address')?.value).toBe(NEW)
	})

	const submit = async (sheet: Awaited<ReturnType<typeof setup>>) => {
		sheet
			.q<HTMLFormElement>('address-form')
			?.dispatchEvent(new Event('submit', { cancelable: true }))
		await sheet.settle()
	}

	it('sends again with the same sign-in after a send that failed', async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			freshIdToken: 'fresh-id-token',
		})
		await sheet.open({ email: NEW })
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.Unavailable))
		await submit(sheet)

		await submit(sheet)

		expect(sheet.freshSignIn.start).not.toHaveBeenCalled()
		expect(sheet.rpc.create).toHaveBeenLastCalledWith({
			email: NEW,
			idToken: 'fresh-id-token',
		})
		expect(sheet.view()).toBe('code')
	})

	it('sends with the new sign-in on a device whose clock is ahead', async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			freshIdToken: 'fresh-id-token',
		})
		// An hour ahead of the server: by this clock every sign-in looks old.
		sheet.auth.user.profile.auth_time = nowSec() - 60 * 60
		await sheet.open({ email: NEW })

		await submit(sheet)

		expect(sheet.freshSignIn.start).not.toHaveBeenCalled()
		expect(sheet.view()).toBe('code')
	})

	it('asks again once that sign-in is older than 5 minutes', async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			freshIdToken: 'fresh-id-token',
			freshAgoSec: 6 * 60,
		})
		await sheet.open({ email: NEW })

		await submit(sheet)

		expect(sheet.rpc.create).not.toHaveBeenCalled()
		expect(sheet.freshSignIn.start).toHaveBeenCalledOnce()
	})

	it.each([
		['sends a new code', undefined],
		['finds the address verified', Code.FailedPrecondition],
	])(
		'stays on the address step when a resend that %s answers afterwards',
		async (_, code) => {
			const sheet = await setup({ pending: verification(OLD, 61) })
			await sheet.open()
			let answer = () => {}
			sheet.rpc.create.mockImplementationOnce(
				() =>
					new Promise<EmailVerification>((resolve, reject) => {
						answer = () =>
							code ? reject(refusal(code)) : resolve(verification(OLD))
					}),
			)
			await sheet.tap('resend')
			await sheet.tap('other-address')

			answer()
			await sheet.settle()

			expect(sheet.view()).toBe('address')
			expect(sheet.q('send-error')).toBeNull()
			expect(sheet.vm.open).toBe(true)
		},
	)

	it(`@spec ${SPEC} "Signed in as another account"`, async () => {
		const sheet = await setup({ user: { emailVerified: true } })

		await sheet.open({ email: NEW, failure: 'otherAccount' })

		expect(sheet.view()).toBe('address')
		expect(sheet.text('send-error')).toBe(
			ja.emailVerification.send.otherAccount,
		)
		expect(sheet.rpc.create).not.toHaveBeenCalled()
	})

	it('asks for a new sign-in when the server finds the last one too old', async () => {
		const sheet = await setup({ signedInAgoSec: 4 * 60 })
		await sheet.open()
		await sheet.tap('other-address')
		sheet.rpc.create.mockRejectedValueOnce(refusal(Code.PermissionDenied))

		await sheet.sendTo(NEW)

		expect(sheet.freshSignIn.start).toHaveBeenCalledOnce()
	})

	it.each([
		[
			'closes it',
			async (sheet: Awaited<ReturnType<typeof setup>>) => sheet.vm.close(),
		],
		[
			'comes back with the browser back',
			async () => {
				const event = new Event('pageshow')
				Object.defineProperty(event, 'persisted', { value: true })
				window.dispatchEvent(event)
			},
		],
	])(
		'does not open again later once the fan leaves the sign-in and %s',
		async (_, leave) => {
			const sheet = await setup({ user: { emailVerified: true } })
			await sheet.open()
			// As oidc-client-ts does: the redirect settles only if the page
			// comes back.
			sheet.freshSignIn.start.mockImplementationOnce(
				() => new Promise<void>(() => {}),
			)
			await sheet.sendTo(NEW)
			expect(loadEmailVerificationResume()).not.toBeNull()

			await leave(sheet)

			expect(loadEmailVerificationResume()).toBeNull()
		},
	)

	it('keeps nothing when the sign-in cannot be started', async () => {
		const sheet = await setup({ user: { emailVerified: true } })
		await sheet.open()
		sheet.freshSignIn.start.mockRejectedValueOnce(new Error('offline'))

		await sheet.sendTo(NEW)

		expect(sheet.text('send-error')).toContain(ja.emailVerification.send.failed)
		expect(loadEmailVerificationResume()).toBeNull()
	})

	it('does not say whether another account has the address', async () => {
		const sheet = await setup({ signedInAgoSec: 60 })
		await sheet.open()
		await sheet.tap('other-address')

		await sheet.sendTo('taken@example.com')

		// The server answers as it does for a free address, so the sheet does.
		expect(sheet.view()).toBe('code')
		expect(sheet.q('code-error')).toBeNull()
		expect(sheet.q('send-error')).toBeNull()
	})
})

describe('email-verification-sheet: closing and analytics', () => {
	it('keeps its title in the language of the app', async () => {
		const sheet = await setup()
		await sheet.open()
		expect(sheet.heading()).toBe(ja.emailVerification.title)

		await sheet.i18n.setLocale('en')
		await sheet.settle()

		expect(sheet.heading()).toBe(en.emailVerification.title)
	})

	it(`@spec ${SPEC} "Closed at the code"`, async () => {
		const sheet = await setup()
		await sheet.open()

		sheet.vm.close()

		expect(sheet.vm.open).toBe(false)
		expect(sheet.analytics.capture.mock.calls).toEqual([
			['email_verification.opened', {}],
			['email_verification.dismissed', { step: 'code' }],
		])
	})

	it('closes with the screen it is on', async () => {
		const sheet = await setup({ user: { emailVerified: true } })
		await sheet.open()

		sheet.vm.detaching()

		expect(sheet.analytics.capture).toHaveBeenLastCalledWith(
			'email_verification.dismissed',
			{ step: 'address' },
		)
	})

	it(`@spec ${SPEC} "Changed address verified"`, async () => {
		const sheet = await setup({
			user: { emailVerified: true },
			pending: verification(NEW),
		})
		await sheet.open()

		await sheet.enter('123456')

		expect(sheet.analytics.capture).toHaveBeenLastCalledWith(
			'email_verification.verified',
			{ is_change: true },
		)
		expect(JSON.stringify(sheet.analytics.capture.mock.calls)).not.toContain(
			'@',
		)
	})
})
