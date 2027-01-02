import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { resolveColor } from '../../../.storybook/contrast'
import { findOverflow } from '../../../.storybook/fits-screen'
import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { expectScreenshot } from '../../../.storybook/screenshot'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import { BusyOnClickCustomAttribute } from '../../custom-attributes/busy-on-click'
import ja from '../../locales/ja/translation.json'
import { IAuthService } from '../../services/auth-service'
import type { AccountLoadErrorKind } from '../../services/events/account-load-failed'
import { IUserStore } from '../../services/user-store'
import { AccountError } from './account-error'

const meta = {
	title: 'Components/AccountError',
	component: AccountError,
} satisfies Meta<typeof AccountError>

export default meta
type Story = StoryObj<typeof meta>

const signOut = fn(async () => {})
const ensureLoaded = fn(async () => {})

/** The account that could not be loaded, over a stand-in for the UserStore. */
const story = (kind: AccountLoadErrorKind, part = false) =>
	defineAureliaStory({
		template: `<div lang="ja" style="padding-inline: ${part ? '1rem' : '0'}"><account-error part.bind="part"></account-error></div>`,
		props: { part },
		register: [AccountError, BusyOnClickCustomAttribute],
		items: [
			Registration.instance(IAuthService, { isAuthenticated: true, signOut }),
			Registration.instance(IUserStore, {
				accountFailed: true,
				loadFailure: { kind, cause: 'service', during: 'start' },
				ensureLoaded,
			}),
		],
	})

/** An account that cannot be used: sign-out and the support address. */
function unusable(
	kind: AccountLoadErrorKind,
	title: string,
	name: string,
	part = false,
) {
	return {
		render: () => story(kind, part),
		play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
			signOut.mockClear()
			const canvas = within(canvasElement)
			await waitFor(() =>
				expect(canvas.getByRole('heading')).toHaveTextContent(title),
			)
			await transitionsEnded(canvasElement)
			// @spec components/infrastructure/fan/web/global/ui-primitives "An account that cannot be used"
			// The staff pass, in red.
			const picture = canvasElement.querySelector('failure-illustration')
			if (!picture) throw new Error('no picture')
			await expect(
				resolveColor(
					canvasElement,
					getComputedStyle(picture).getPropertyValue('--_hue'),
				),
			).toBe(resolveColor(canvasElement, 'var(--color-error)'))
			// Trying again cannot help, so it is not offered.
			await expect(
				canvas.queryByRole('button', { name: ja.failure.retry }),
			).not.toBeInTheDocument()
			// The address opens the fan's mail app, with the subject filled in.
			await expect(canvas.getByRole('link').getAttribute('href')).toMatch(
				new RegExp(
					`^mailto:[^?]+@[^?]+\\?subject=${encodeURIComponent(ja.failure.supportSubject)}$`,
				),
			)
			await atEveryPhoneWidthAndLanguage(
				canvasElement.querySelector('account-error') as HTMLElement,
				async () => {
					await expect(findOverflow()).toEqual([])
				},
			)
			await atWidth(360, async () => {
				await expectScreenshot(canvasElement, name)
			})
			await userEvent.click(
				canvas.getByRole('button', { name: ja.failure.signOut }),
			)
			await expect(signOut).toHaveBeenCalledOnce()
		},
	} satisfies Story
}

export const AddressTaken = unusable(
	'already_exists',
	ja.failure.accountTaken.title,
	'account-error-taken',
)
export const Removed = unusable(
	'failed_precondition',
	ja.failure.accountRemoved.title,
	'account-error-removed',
)
/** In a section of Settings. */
export const RemovedPart = unusable(
	'failed_precondition',
	ja.failure.accountRemoved.title,
	'account-error-removed-part',
	true,
)

/** Any other failure: the page error of its cause, which loads the User again. */
export const CanTryAgain = {
	render: () => story('other'),
	play: async ({ canvasElement }) => {
		ensureLoaded.mockClear()
		const canvas = within(canvasElement)
		const retry = await canvas.findByRole('button', { name: ja.failure.retry })
		await expect(canvas.queryByRole('link')).not.toBeInTheDocument()
		await userEvent.click(retry)
		await expect(ensureLoaded).toHaveBeenCalledOnce()
		await waitFor(() => expect(retry).not.toHaveAttribute('data-busy'))
	},
} satisfies Story
