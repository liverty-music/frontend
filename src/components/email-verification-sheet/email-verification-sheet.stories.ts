import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Code, ConnectError } from '@connectrpc/connect'
import { bindable, CustomElement, Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { IEmailVerificationRpcClient } from '../../adapter/rpc/client/email-verification-client'
import type { EmailVerificationResume } from '../../adapter/storage/email-verification-storage'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import type { EmailVerification } from '../../entities/email-verification'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import en from '../../locales/en/translation.json'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import { IFreshSignInService } from '../../services/fresh-sign-in-service'
import { IUserStore } from '../../services/user-store'
import { StatePlaceholder } from '../state-placeholder/state-placeholder'
import { EmailVerificationSheet } from './email-verification-sheet'

const EMAIL = 'tanaka.hanako.liverty@example.co.jp'
const NEW_EMAIL = 'hanako@example.com'

interface Setup {
	/** Set when the fan is back from signing in for another address. */
	resume?: EmailVerificationResume
	/** The sign-in the sheet asked for was made. */
	signedInAgain?: boolean
	verified?: boolean
	/** Seconds since the pending code was created; no pending code if absent. */
	pendingAgeSec?: number
	/** The status Confirm refuses the code with. */
	confirmFails?: Code
	/** The status Create refuses with. */
	createFails?: Code
	/** The status reading the EmailVerification fails with. */
	readFails?: Code
	/** Reading never answers. */
	isLoading?: boolean
}

const refusal = (code: Code) => new ConnectError('refused', code)

/** Hosts the sheet and opens it, as Settings does. */
class Opener {
	@bindable public resume?: EmailVerificationResume
	public sheet!: EmailVerificationSheet

	public attached(): void {
		void this.sheet.show(this.resume)
	}
}
const OpenerElement = CustomElement.define(
	{
		name: 'email-verification-sheet-opener',
		template:
			'<email-verification-sheet component.ref="sheet"></email-verification-sheet>',
		bindables: ['resume'],
		dependencies: [EmailVerificationSheet],
	},
	Opener,
)

/** The sheet on a phone, over stand-ins for the server and the session. */
function story(setup: Setup = {}) {
	const user = {
		id: 'user-1',
		email: EMAIL,
		emailVerified: setup.verified ?? false,
	}
	const pending = (): EmailVerification | undefined =>
		setup.pendingAgeSec === undefined
			? undefined
			: {
					email: user.emailVerified ? NEW_EMAIL : EMAIL,
					createTime: new Date(Date.now() - setup.pendingAgeSec * 1000),
				}

	return defineAureliaStory({
		template:
			'<email-verification-sheet-opener resume.bind="resume"></email-verification-sheet-opener>',
		props: { resume: setup.resume },
		register: [OpenerElement, StatePlaceholder, BusyOnClickCustomAttribute],
		items: [
			Registration.instance(IUserStore, {
				current: user,
				refresh: () =>
					setup.isLoading ? new Promise(() => {}) : Promise.resolve(user),
				confirmEmail: async () => {
					if (setup.confirmFails) throw refusal(setup.confirmFails)
					return { ...user, emailVerified: true }
				},
			}),
			Registration.instance(IEmailVerificationRpcClient, {
				get: async () => {
					if (setup.readFails) throw refusal(setup.readFails)
					return pending()
				},
				create: async (change?: { email: string }) => {
					if (setup.createFails) throw refusal(setup.createFails)
					return { email: change?.email ?? EMAIL, createTime: new Date() }
				},
			}),
			Registration.instance(IAuthService, {
				ready: Promise.resolve(),
				user: {
					id_token: 'id-token',
					profile: { auth_time: Math.floor(Date.now() / 1000) },
				},
			}),
			Registration.instance(IFreshSignInService, {
				sessionFor: () =>
					setup.signedInAgain
						? { idToken: 'fresh-id-token', receivedAt: Date.now() }
						: null,
				start: async () => {},
				discard: () => {},
			}),
			Registration.instance(IAnalyticsService, { capture: fn() }),
		],
	})
}

const meta = {
	title: 'Components/EmailVerificationSheet',
	component: EmailVerificationSheet,
	// A phone; switch the viewport to see other sizes.
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof EmailVerificationSheet>

export default meta
type Story = StoryObj<typeof meta>

type Messages = typeof ja.emailVerification

/** The sheet's content, once it shows the step and has slid in. */
async function shown(
	canvasElement: HTMLElement,
	view: 'loading' | 'loadFailed' | 'code' | 'address' | 'verified',
): Promise<HTMLElement> {
	const content = await waitFor(() => {
		const found = canvasElement.ownerDocument.querySelector<HTMLElement>(
			`[data-testid="email-verification-sheet"][data-view="${view}"]`,
		)
		if (!found) throw new Error(`the sheet does not show the ${view} step`)
		return found
	})
	await waitFor(() => expect(content.closest(':popover-open')).not.toBeNull())
	await transitionsEnded(content.closest(':popover-open') as Element)
	return content
}

/**
 * The sheet says these messages in both languages, and nothing of it runs past
 * a phone's width.
 */
async function expectMessages(
	content: HTMLElement,
	messages: (m: Messages) => string[],
): Promise<void> {
	const host = content.closest<HTMLElement>('email-verification-sheet')
	if (!host) throw new Error('no sheet element')
	await atEveryPhoneWidthAndLanguage(host, async (language) => {
		const m: Messages =
			language === 'en' ? en.emailVerification : ja.emailVerification
		for (const message of messages(m)) {
			// A message with a value in it is checked by the words around it.
			const words = message.split(/{{\w+}}/).filter((w) => w.trim() !== '')
			for (const part of words)
				await expect(content.textContent).toContain(part)
		}
		await expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth)
	})
}

/**
 * Close the open sheet at the end of a test run. Chromium intermittently
 * crashes when a story's root is torn down with its sheet still open in the
 * top layer (see the stage setup guide stories).
 */
function closeSheetsAfterTest(): void {
	if (import.meta.env.MODE !== 'test') return
	for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
		el.hidePopover()
	}
}

/** Type a whole code, which confirms it. */
async function enterCode(content: HTMLElement): Promise<void> {
	await userEvent.type(within(content).getByRole('textbox'), '123456')
}

export const Loading = {
	render: () => story({ isLoading: true }),
	play: async ({ canvasElement }) => {
		await shown(canvasElement, 'loading')
		closeSheetsAfterTest()
	},
} satisfies Story

export const LoadFailed = {
	render: () => story({ readFails: Code.Unavailable }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'loadFailed')
		await expectMessages(content, (m) => [m.loadFailed])
		closeSheetsAfterTest()
	},
} satisfies Story

/** The code step, counting down to a new code. */
export const CodeSent = {
	render: () => story({ pendingAgeSec: 20 }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'code')
		await expectMessages(content, (m) => [
			m.sentTo,
			m.codeLabel,
			m.spam,
			m.resendIn,
			m.otherAddress,
		])
		await expect(content.textContent).toContain(EMAIL)
		closeSheetsAfterTest()
	},
} satisfies Story

export const SentAgain = {
	render: () => story({ pendingAgeSec: 61 }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'code')
		await userEvent.click(
			within(content).getByTestId('email-verification-resend'),
		)
		await waitFor(() =>
			expect(
				within(content).getByTestId('email-verification-resent'),
			).toBeVisible(),
		)
		await expectMessages(content, (m) => [m.resent])
		closeSheetsAfterTest()
	},
} satisfies Story

/** A right code: the sheet says the address is verified before it closes. */
export const Verified = {
	render: () => story({ pendingAgeSec: 61 }),
	play: async ({ canvasElement }) => {
		const typed = await shown(canvasElement, 'code')
		await enterCode(typed)
		const content = await shown(canvasElement, 'verified')
		await expect(
			content.querySelector('.email-verification-code-step'),
		).toHaveAttribute('inert')
		await expectMessages(content, (m) => [m.verified])
		closeSheetsAfterTest()
	},
} satisfies Story

/** A refused code, then what the sheet says about it. */
function refused(confirmFails: Code, message: (m: Messages) => string) {
	return {
		render: () => story({ pendingAgeSec: 61, confirmFails }),
		play: async ({ canvasElement }) => {
			const content = await shown(canvasElement, 'code')
			await enterCode(content)
			await waitFor(() =>
				expect(
					within(content).getByTestId('email-verification-code-error'),
				).toBeVisible(),
			)
			await expectMessages(content, (m) => [message(m)])
			closeSheetsAfterTest()
		},
	} satisfies Story
}

export const WrongCode = refused(Code.InvalidArgument, (m) => m.code.wrong)
export const DeadCode = refused(Code.FailedPrecondition, (m) => m.code.dead)
export const TooManyTries = refused(
	Code.ResourceExhausted,
	(m) => m.code.tooMany,
)
export const AddressTaken = refused(Code.AlreadyExists, (m) => m.code.taken)
export const ConfirmFailed = refused(Code.Unavailable, (m) => m.code.failed)

/** No new code could be asked for. */
function notSent(createFails: Code, message: (m: Messages) => string) {
	return {
		render: () => story({ pendingAgeSec: 61, createFails }),
		play: async ({ canvasElement }) => {
			const content = await shown(canvasElement, 'code')
			await userEvent.click(
				within(content).getByTestId('email-verification-resend'),
			)
			await waitFor(() =>
				expect(
					within(content).getByTestId('email-verification-send-error'),
				).toBeVisible(),
			)
			await expectMessages(content, (m) => [message(m)])
			closeSheetsAfterTest()
		},
	} satisfies Story
}

export const TooManyRequests = notSent(
	Code.ResourceExhausted,
	(m) => m.send.tooMany,
)
export const SendFailed = notSent(Code.Unavailable, (m) => m.send.failed)

/** Changing a verified address. */
export const Address = {
	render: () => story({ verified: true }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await expectMessages(content, (m) => [
			m.addressKept,
			m.addressLabel,
			m.sendCode,
		])
		closeSheetsAfterTest()
	},
} satisfies Story

export const AddressInvalid = {
	render: () => story({ verified: true }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await userEvent.type(within(content).getByRole('textbox'), 'not-an-address')
		await userEvent.click(
			within(content).getByTestId('email-verification-send'),
		)
		await expectMessages(content, (m) => [m.addressInvalid])
		closeSheetsAfterTest()
	},
} satisfies Story

export const AddressAlreadyVerified = {
	render: () => story({ verified: true, createFails: Code.FailedPrecondition }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await userEvent.type(within(content).getByRole('textbox'), EMAIL)
		await userEvent.click(
			within(content).getByTestId('email-verification-send'),
		)
		await expectMessages(content, (m) => [m.send.alreadyVerified])
		closeSheetsAfterTest()
	},
} satisfies Story

/** Back from the sign-in, the typed address ready to send. */
export const AfterSignInAgain = {
	render: () =>
		story({
			verified: true,
			signedInAgain: true,
			resume: { email: NEW_EMAIL },
		}),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await expect(within(content).getByRole('textbox')).toHaveValue(NEW_EMAIL)
		closeSheetsAfterTest()
	},
} satisfies Story

export const OtherAccount = {
	render: () =>
		story({
			verified: true,
			resume: { email: NEW_EMAIL, failure: 'otherAccount' },
		}),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await expectMessages(content, (m) => [m.send.otherAccount])
		closeSheetsAfterTest()
	},
} satisfies Story

export const SignInFailed = {
	render: () =>
		story({ verified: true, resume: { email: NEW_EMAIL, failure: 'failed' } }),
	play: async ({ canvasElement }) => {
		const content = await shown(canvasElement, 'address')
		await expectMessages(content, (m) => [m.send.signInFailed])
		closeSheetsAfterTest()
	},
} satisfies Story
