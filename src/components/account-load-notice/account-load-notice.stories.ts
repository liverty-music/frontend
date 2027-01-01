import { IRouter } from '@aurelia/router'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import { IAuthService } from '../../services/auth-service'
import type { AccountLoadErrorKind } from '../../services/events/account-load-failed'
import { IUserStore } from '../../services/user-store'
import { AccountLoadNotice } from './account-load-notice'

// The notice of a signed-in fan whose User could not be loaded, with fake
// services: one story for a failure a new try can mend, one for an account
// that cannot be used.

const meta = {
	title: 'Components/AccountLoadNotice',
	component: AccountLoadNotice,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof AccountLoadNotice>

export default meta
type Story = StoryObj<typeof meta>

function notice(kind: AccountLoadErrorKind) {
	return defineAureliaStory({
		template: '<account-load-notice></account-load-notice>',
		register: [AccountLoadNotice],
		items: [
			Registration.instance(IAuthService, {
				isAuthenticated: true,
				signOut: async () => {},
			}),
			Registration.instance(IUserStore, {
				loadFailure: { kind, during: 'sign_in' },
				ensureLoaded: async () => undefined,
			}),
			Registration.instance(IRouter, { load: async () => true }),
		],
	})
}

function shows(testIds: string[]): Story['play'] {
	return async ({ canvasElement }) => {
		for (const id of testIds) {
			await waitFor(() =>
				expect(
					canvasElement.querySelector(`[data-testid="${id}"]`),
				).not.toBeNull(),
			)
		}
	}
}

/** The account could not be loaded; the fan can try again. */
export const CouldNotLoad: Story = {
	render: () => notice('unavailable'),
	play: shows(['account-load-retry']),
}

/** The account cannot be used: sign out, or write to support. */
export const CannotBeUsed: Story = {
	render: () => notice('already_exists'),
	play: shows(['account-load-sign-out', 'account-load-support']),
}
